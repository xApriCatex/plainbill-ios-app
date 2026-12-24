// App state: the business, clients, invoices and estimates, saved as one file on the phone as the person types.
import { useSyncExternalStore } from 'react';
import { getLocales } from 'expo-localization';
import { AppState } from 'react-native';

import { readBackup, restored, type Contents } from './backup';
import { DAMAGED_COPY, repairData } from './repair';
import { clearOldLogos, clearOldShares, deleteLogo, saveLogo } from './files';
import { dayOf, emptyBusiness, type Data, type Kind } from './model';
import { canBillIn } from './money';
import * as ops from './ops';
import * as sends from './sends';
import { clearOlderCopy, readAside, readSecret, readText, tookOlderCopy, writeSecret, writeText } from './storage';
import { AppError } from './error-words';

export type State = {
  ready: boolean;
  data: Data;
  /** Today in days since 1970, in the phone's calendar; moves on at midnight and when the app comes back. */
  today: number;
  /** "2026-11": the month the free sends are counted in. */
  month: string;
  /** Invoices sent on the free plan, as "2026-11:INV-0004". */
  sent: readonly string[];
  /** The data file is there but could not be read. Nothing is saved over it, so nothing is lost. */
  loadFailed: boolean;
  /** The last save failed (a full phone, say). Kept in memory and tried again on the next change or return. */
  saveFailed: boolean;
  saveWaiting: boolean;
  allowanceUnread: boolean;
  cleanupFailed: boolean;
  /** How many damaged records were repaired or left out when the data file was read (rule 41); 0 for none. */
  repaired: number;
  /** The main data file was damaged, so the copy saved just before it opened instead (Codex 1.0.3 read). */
  olderCopy: boolean;
  /** Goes up on every restore, so screens opened before it know their document may be gone. */
  era: number;
};

const DATA_FILE = 'plainbill.json';
const SENT_KEY = 'sent';

// Separate from the dismissible home notice and the book/backup formats. A normal
// save of the repaired book must not erase the warning on the next launch.
const DAMAGE = 'plainbill.repairs';
let affected = 0;
let recorded = '';
let repairStamp = '';
let unarchived: string | null = null;
export function damagedRecords() {
  return affected + state.data.items.filter(i => i.review).length;
}
/** Those repaired or left out: unlike a line marked for review, nothing on a document shows where they were. */
export const lostRecords = () => affected;

// Keep the legacy first slot. Numbered originals are included in readAside's logo sweep.
async function keepOriginal(raw: string) {
  for (let n = 0; ; n++) {
    const name = n ? `${DATA_FILE}.records.damaged-${n}` : DAMAGED_COPY;
    const copy = await readText(name);
    if (copy === raw) return n;
    if (copy === null) {
      await writeText(name, raw);
      return n;
    }
  }
}

function localCurrency(): string {
  try {
    const c = getLocales()[0]?.currencyCode;
    // A currency with more than two decimals cannot be kept to the cent, so it is not the starting choice.
    return c && canBillIn(c) ? c : 'USD';
  } catch {
    return 'USD';
  }
}

const empty = (): Data => ({ business: emptyBusiness(localCurrency()), clients: [], docs: [], items: [] });

let state: State = {
  ready: false,
  data: empty(),
  today: dayOf(new Date()),
  month: sends.monthOf(new Date()),
  sent: [],
  loadFailed: false,
  saveFailed: false,
  saveWaiting: false,
  allowanceUnread: false,
  cleanupFailed: false,
  repaired: 0,
  olderCopy: false,
  era: 0,
};
const listeners = new Set<() => void>();

function set(next: Partial<State>) {
  state = { ...state, ...next };
  listeners.forEach(l => l());
}

export function getState() {
  return state;
}

export function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Pick a single value (or a piece of the data, which keeps its identity until it changes). */
export function useStore<T>(pick: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => pick(state), () => pick(state));
}

// ---- saving: one write at a time, a newer state replaces any waiting one; the file swap itself is atomic ----
let writing: Promise<void> | null = null;
let restoringWrite: Promise<void> | null = null;
let pending = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let owedTimer: ReturnType<typeof setTimeout> | null = null;
const SAVE_WARNING_MS = 3000;

function startOwing() {
  if (owedTimer || state.saveWaiting) return;
  owedTimer = setTimeout(() => {
    owedTimer = null;
    set({ saveWaiting: true });
  }, SAVE_WARNING_MS);
  (owedTimer as { unref?: () => void }).unref?.();
}

function saved() {
  if (owedTimer) clearTimeout(owedTimer);
  owedTimer = null;
  if (state.saveWaiting || state.saveFailed) set({ saveWaiting: false, saveFailed: false });
  retryLogoCleanup();
}

const obsoleteLogos = new Set<string>();

function retryLogoCleanup() {
  // Anything still owed may be the very change that stopped using the logo: the saved book could still name it.
  if (state.loadFailed || state.saveFailed || state.saveWaiting || owedTimer || restoringWrite || writing && pending) return;
  for (const name of obsoleteLogos) {
    try {
      if (name !== state.data.business.logo) deleteLogo(name);
      obsoleteLogos.delete(name);
    } catch {
      // The filename stays in the queue. On restart, the logo sweep finds unreferenced files again.
    }
  }
  const cleanupFailed = obsoleteLogos.size > 0;
  if (state.cleanupFailed !== cleanupFailed) set({ cleanupFailed });
}

function validBook(raw: string) {
  try {
    const parsed = JSON.parse(raw);
    return !!parsed?.business && typeof parsed.business === 'object' && !Array.isArray(parsed.business) && Array.isArray(parsed.docs);
  } catch {
    return false;
  }
}

function writeBook(data: Data, sent: readonly string[]) {
  return writeText(DATA_FILE, JSON.stringify({ v: 1, ...data, sent }), validBook);
}

function saveNow(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  if (restoringWrite) return restoringWrite.catch(() => undefined).then(saveNow);
  if (state.loadFailed) return Promise.resolve();
  pending = true;
  startOwing();
  if (writing) return writing;
  writing = (async () => {
    while (pending) {
      pending = false;
      try {
        // The counted free sends ride along in the book's own file as a second copy of the keychain list, so a
        // keychain that refuses a write never loses them at the next start (counts only ever grow: both are merged).
        const { data, sent } = state;
        if (recorded !== repairStamp) {
          await writeText(DAMAGE, repairStamp);
          recorded = repairStamp;
        }
        await writeBook(data, sent);
        if (noted && sent.includes(noted.key)) noted = null;
        if (!pending) saved();
      } catch {
        if (!state.saveFailed) set({ saveFailed: true });
      }
    }
    writing = null;
  })();
  return writing;
}

/** Typing saves a quarter of a second after the last key; an active pass also picks up intervening edits. */
function save() {
  startOwing();
  if (writing && !state.loadFailed) {
    pending = true;
    return;
  }
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void saveNow(), 250);
  (timer as { unref?: () => void }).unref?.();
}

/** Waits until everything so far is on disk. False when it could not be written. */
export async function flush(): Promise<boolean> {
  await saveNow();
  return !state.saveFailed && !state.loadFailed;
}

/** The home screen notice about repaired records has been read. */
export function dismissRepaired() {
  set({ repaired: 0 });
}

/** The home screen notice about the earlier copy has been read. */
export function dismissOlderCopy() {
  clearOlderCopy?.(DATA_FILE);
  set({ olderCopy: false });
}

export async function retrySave() {
  if (state.loadFailed) await retryLoad();
  if (!state.loadFailed) {
    if (state.saveFailed || state.saveWaiting) await within(saveNow()).catch(() => undefined);
    else if (state.cleanupFailed) retryLogoCleanup();
    await reloadSentIfNeeded();
  }
}

function commit(data: Data) {
  if (data === state.data) return;
  set({ data });
  save();
}

// ---- start-up ----
let started = false;

/** Rule 43fa: a read at start-up that never answers (a phone still locked after a restart) must not hold the splash.
 *  Past the limit it counts as a failed read: the book opens locked with Try again, never as "nothing saved". */
export const START_READ_MS = 8000;
export function within<T>(p: Promise<T>, ms = START_READ_MS): Promise<T> {
  return new Promise<T>((res, rej) => {
    const t = setTimeout(() => rej(new Error('no answer')), ms);
    (t as { unref?: () => void }).unref?.();
    p.then(
      v => {
        clearTimeout(t);
        res(v);
      },
      e => {
        clearTimeout(t);
        rej(e);
      },
    );
  });
}

/** Reads the book from the phone. A file that cannot be read locks saving (never "treat as empty"); the person can
 *  try again from the warning (retryLoad). A restore that lands meanwhile wins: its book is not replaced. */
let loadVersion = 0;

async function loadBook() {
  const era = state.era;
  const version = ++loadVersion;
  const current = () => version === loadVersion && era === state.era;
  const work = readText(DATA_FILE, validBook).then(async raw => {
    // Kept on the phone until read, so a stop before the notice is seen still shows it next time.
    const older = tookOlderCopy?.(DATA_FILE) === true;
    if (!current()) return;
    if (raw === null) {
      if (state.loadFailed) openBook(state.data, state.sent, state.repaired);
      return;
    }
    const parsed: unknown = JSON.parse(raw);
    // Read record by record: one damaged record is repaired or left out, never the reason the rest is hidden.
    const r = repairData(parsed, localCurrency(), dayOf(new Date()));
    if (!r) throw new Error('shape');
    const rawSent = (parsed as { sent?: unknown }).sent;
    const { held, damaged } = sends.inspectSent(rawSent === undefined ? [] : rawSent);
    const fileSent = damaged ? sends.merge(held, [sends.exhausted(sends.monthOf(new Date()))]) : held;
    const fixed = r.fixed + (damaged ? 1 : 0);
    let slot: number | undefined;
    if (fixed > 0) {
      unarchived = raw;
      // Make readable records available while their original bytes are being kept. A hung copy still locks the book.
      if (!failedData) {
        failedData = r.data;
        set({ data: r.data, repaired: fixed, loadFailed: true });
      }
      slot = await keepOriginal(raw);
      if (unarchived === raw) unarchived = null;
    }
    // This small note only counts. One that can't be read never keeps a readable book shut: it is counted as one.
    const previous = await within(readText(DAMAGE), 3000).catch(e => { console.warn('repair count', e); return 'unread'; });
    if (!current()) return;
    // Store the archive slot with its count. If the book write failed after the
    // count landed, reopening the same damaged original must not count it twice.
    recorded = previous ?? '';
    const entry = /^(\d+):(\d+)$/.exec(recorded);
    affected = Number(entry?.[2] ?? (recorded ? 1 : 0));
    repairStamp = recorded;
    if (slot !== undefined && String(slot) !== entry?.[1]) {
      affected += fixed - (r.marked ?? 0);
      repairStamp = `${slot}:${affected}`;
    }
    openBook(r.data, sends.merge(state.sent, fileSent), fixed);
    if (older) set({ olderCopy: true });
    if (damaged) void saveNow();
  });
  await within(work).catch(() => {
    if (current()) lockBook();
  });
}

let failedData: Data | null = null;
let lockedBusiness: Partial<Data['business']> = {};
export const editedUnderWarning = () => state.loadFailed && failedData !== null && state.data !== failedData;

function lockBook() {
  failedData ??= state.data;
  set({ loadFailed: true });
}

function overlay<T extends object>(before: T, edited: T, loaded: T): T {
  const changes = (Object.keys({ ...before, ...edited }) as (keyof T)[]).filter(key => before[key] !== edited[key]);
  const result = { ...loaded };
  for (const key of changes) {
    if (Object.hasOwn(edited, key)) result[key] = edited[key];
    else delete result[key];
  }
  return result;
}

function overlayRows<T extends { id: number }>(before: T[], edited: T[], loaded: T[]): T[] {
  if (before === edited) return loaded;
  const baseline = new Map(before.map(row => [row.id, row]));
  const changes = new Map(edited.map(row => [row.id, row]));
  const known = new Set(loaded.map(row => row.id));
  return loaded.flatMap(row => {
    const original = baseline.get(row.id);
    const edit = changes.get(row.id);
    return original ? (edit ? [overlay(original, edit, row)] : []) : [row];
  }).concat(edited.filter(row => !baseline.has(row.id) && !known.has(row.id)));
}

function openBook(loaded: Data, sent: readonly string[], repaired: number) {
  const edited = state.data;
  const before = failedData;
  const explicit = lockedBusiness;
  failedData = null;
  lockedBusiness = {};
  const changed = before !== null && before !== edited;
  const data = changed ? {
    ...loaded,
    business: { ...overlay(before.business, edited.business, loaded.business), ...explicit },
    clients: overlayRows(before.clients, edited.clients, loaded.clients),
    docs: overlayRows(before.docs, edited.docs, loaded.docs),
    items: overlayRows(before.items, edited.items, loaded.items),
    lastId: Math.max(loaded.lastId ?? 0, edited.lastId ?? 0),
  } : loaded;
  set({ data, sent, repaired, loadFailed: false });
  if (changed) save();
}

let loading: Promise<void> | null = null;
let loadAgain = false;

function load() {
  if (!loading) loading = (async () => {
    do {
      loadAgain = false;
      await loadBook();
    } while (loadAgain && state.loadFailed);
  })().finally(() => (loading = null));
  return loading;
}

/** "Try again" on the could-not-read warning: reads the file again. True once the book is open and saving is back. */
export async function retryLoad(): Promise<boolean> {
  if (!state.loadFailed) return true;
  if (loading) loadAgain = true;
  await load();
  // The book's own copy of the counted sends goes back into the keychain (readSent writes what it lacks).
  if (!state.loadFailed) await readSent();
  return !state.loadFailed;
}

export async function init() {
  if (started) return;
  started = true;
  set({ allowanceUnread: true });
  await load();
  await readSent();
  try {
    clearOldShares(); // shared PDFs, backups and spreadsheets more than a day old (rule 42p)
  } catch {
    // Housekeeping only; never stops the app opening.
  }
  // Logos nothing uses any more (rule 42w). Only when the book read back: an unreadable book may use any of them.
  // The copy kept aside from a repaired file keeps its logo too.
  if (!state.loadFailed) {
    try {
      const aside = await within(readText(DAMAGED_COPY));
      const copies = [aside ?? '', ...(await within(readAside(DATA_FILE)))];
      const keep = [state.data.business.logo, ...copies.flatMap(t => t.match(/logo-\d+\.[a-z0-9]+/gi) ?? [])];
      clearOldLogos(keep.filter((n): n is string => !!n));
    } catch {
      // Housekeeping only: tried again at the next launch.
    }
  }
  AppState.addEventListener('change', s => {
    if (s !== 'active') void saveNow();
    else {
      if (state.saveFailed) void saveNow();
      tick();
    }
  });
  tick();
  set({ ready: true });
}

// ---- the date: re-checked at midnight while open, and on every return to the app ----
let midnight: ReturnType<typeof setTimeout> | null = null;
function tick() {
  const now = new Date();
  const today = dayOf(now);
  const month = sends.monthOf(now);
  if (today !== state.today || month !== state.month) set({ today, month });
  if (midnight) clearTimeout(midnight);
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
  midnight = setTimeout(tick, Math.max(1000, next.getTime() - now.getTime()));
  (midnight as { unref?: () => void }).unref?.();
}

// ---- documents ----
export const NUMBERS_FULL = ops.NUMBERS_FULL;
/** False once no unused number is left for [kind]: then nothing is created (two documents never share a number). */
export const numbersLeft = (kind: Kind) => ops.numbersLeft(state.data, kind);

/** The new document's id. Throws NUMBERS_FULL (and creates nothing) when no number is left: ask numbersLeft first. */
export function createDoc(kind: Kind): number {
  const r = ops.newDoc(state.data, kind, dayOf(new Date()));
  commit(r.data);
  return r.id;
}

export function convertToInvoice(estimateId: number): number | null {
  const r = ops.convertToInvoice(state.data, estimateId, dayOf(new Date()));
  if (!r) return null;
  commit(r.data);
  return r.id;
}

export function duplicate(docId: number): number | null {
  const r = ops.duplicate(state.data, docId, dayOf(new Date()));
  if (!r) return null;
  commit(r.data);
  return r.id;
}

export const editDoc = (id: number, change: Parameters<typeof ops.editDoc>[2]) => commit(ops.editDoc(state.data, id, change));
export const setClient = (id: number, clientId: number | null) => commit(ops.setClient(state.data, id, clientId));
export const setIssueDay = (id: number, day: number) => commit(ops.setIssueDay(state.data, id, day));
export const setDueDay = (id: number, day: number) => commit(ops.setDueDay(state.data, id, day));
export const setStatus = (id: number, s: Parameters<typeof ops.setStatus>[2]) => commit(ops.setStatus(state.data, id, s));
/** True when it was deleted; false when it changed (sent, paid) after the person was asked, so nothing was. */
export function deleteDoc(id: number, seen: Parameters<typeof ops.deleteDocIfStill>[2]): boolean {
  const before = state.data;
  const next = ops.deleteDocIfStill(before, id, seen);
  commit(next);
  return next !== before;
}
export const dropIfEmpty = (id: number) => commit(ops.dropIfEmpty(state.data, id));

export function addItem(docId: number, fill?: Parameters<typeof ops.addItem>[2]): number {
  const r = ops.addItem(state.data, docId, fill);
  commit(r.data);
  return r.id;
}
export const editItem = (id: number, change: Parameters<typeof ops.editItem>[2]) => commit(ops.editItem(state.data, id, change));
export const removeItem = (id: number) => commit(ops.removeItem(state.data, id));

// ---- clients ----
export function createClient(fill?: Parameters<typeof ops.newClient>[1]): number {
  const r = ops.newClient(state.data, fill);
  commit(r.data);
  return r.id;
}
export const editClient = (id: number, change: Parameters<typeof ops.editClient>[2]) => commit(ops.editClient(state.data, id, change));
export const deleteClient = (id: number) => commit(ops.deleteClient(state.data, id));
export const dropClientIfBlank = (id: number) => commit(ops.dropClientIfBlank(state.data, id));
export const leaveClient = (id: number) => commit(ops.leaveClient(state.data, id));

// ---- business ----
export function editBusiness(change: Partial<Omit<Data['business'], 'logo' | 'lastInvoiceNo' | 'lastEstimateNo'>>) {
  if (state.loadFailed) lockedBusiness = { ...lockedBusiness, ...change };
  commit({ ...state.data, business: { ...state.data.business, ...change } });
}

/** Saves the new logo file, swaps it in and saves; the old file is removed only once that save is on the phone. */
/** True once the new logo is saved on the phone; false when the save failed (the banner says so and it is retried). */
export async function setLogo(base64: string | null, ext = 'png', current = () => true): Promise<boolean> {
  const era = state.era;
  const previous = state.data.business.logo;
  const name = base64 ? await saveLogo(base64, ext) : null;
  if (!current() || state.era !== era || state.data.business.logo !== previous) {
    if (name && name !== state.data.business.logo) {
      obsoleteLogos.add(name);
      retryLogoCleanup();
    }
    return false;
  }
  if (previous && previous !== name) obsoleteLogos.add(previous);
  if (state.loadFailed) lockedBusiness = { ...lockedBusiness, logo: name };
  commit({ ...state.data, business: { ...state.data.business, logo: name } });
  return flush();
}

// ---- free sends ----
export function canSend(number: string, unlocked: boolean, now = new Date()): boolean {
  return (unlocked || !state.allowanceUnread) && sends.canSend(state.sent, unlocked, now, number);
}

/** Counts one free send in memory only, called once the share sheet says the PDF went somewhere: the next book save
 *  carries it in the same write as the invoice's new status, and the keychain copy follows (reloadSentIfNeeded). */
export function noteSend(number: string, now = new Date()): string | null {
  const sent = sends.countSend(state.sent, now, number);
  if (sent.length === state.sent.length) return null;
  set({ sent });
  noted = { key: sent[sent.length - 1], wasUnsaved: sentUnsaved };
  sentUnsaved = true;
  return noted.key;
}
let noted: { key: string; wasUnsaved: boolean } | null = null;

/** Takes back a count made by noteSend whose save failed (APP-CHECKLIST rule 41d: a failed save charges nothing). */
export function forgetSend(key: string) {
  if (noted?.key !== key) return;
  if (state.sent.includes(key)) set({ sent: state.sent.filter(k => k !== key) });
  // Nothing is left for the keychain to take unless something already was.
  if (noted?.key === key) sentUnsaved = noted.wasUnsaved;
  noted = null;
}

/** Counts one free send and writes both copies: the keychain and the book's own file. */
export async function countSend(number: string, now = new Date()) {
  if (!noteSend(number, now)) return;
  await saveNow();
  if (!state.saveFailed && !state.loadFailed) await writeSent();
}

/** False while the keychain's list of counted sends could not be read: a backup made now could leave some out. */
export const sentKnown = () => !state.allowanceUnread;

// The whole list is written each time, so a write the keychain refused is repaired by the next one.
let sentUnsaved = false;
let sentWriting: Promise<unknown> = Promise.resolve();
function writeSent() {
  const run = sentWriting.then(async () => {
    if (state.allowanceUnread || noted) return;
    const sent = state.sent;
    const ok = await writeSecret(SENT_KEY, JSON.stringify(sent)).catch(() => false);
    sentUnsaved = !ok || sent !== state.sent;
  });
  sentWriting = run.catch(() => undefined);
  return run;
}

let readingSent: Promise<void> | null = null;
let readSentAgain = false;

function readSent(retry = false): Promise<void> {
  if (readingSent) {
    readSentAgain ||= retry;
    return readingSent;
  }
  readingSent = (async () => {
    do {
      readSentAgain = false;
      await readSentOnce();
    } while (readSentAgain && state.allowanceUnread);
  })().finally(() => (readingSent = null));
  return readingSent;
}

async function readSentOnce() {
  // A keychain that never answers counts as unread (asked again before a send), never as an empty list.
  const raw = await within(readSecret(SENT_KEY)).catch(() => undefined);
  if (raw === undefined) {
    set({ allowanceUnread: true });
    return;
  }
  let value: unknown = [];
  if (raw !== null) {
    try {
      value = JSON.parse(raw);
    } catch {
      value = null;
    }
  }
  const { held, damaged } = sends.inspectSent(value);
  const sent = sends.merge(held, state.sent, damaged ? [sends.exhausted(sends.monthOf(new Date()))] : []);
  set({ sent, allowanceUnread: false });
  if (damaged) await within(saveNow()).catch(() => undefined);
  if (damaged || sent.length !== held.length || sent.some(k => !held.includes(k))) {
    sentUnsaved = true;
    await within(writeSent()).catch(() => undefined);
  }
}

/** Before a send: a keychain that could not be read at start is asked again, and an unsaved count is written again. */
export async function reloadSentIfNeeded() {
  if (state.allowanceUnread) await readSent(true);
  if (sentUnsaved) await within(writeSent()).catch(() => undefined);
}

// ---- restore ----
export function readBackupText(text: string): Contents {
  return readBackup(text, localCurrency());
}

/** The picture type of a logo from a backup, read from its first bytes (backups from other phones may hold any). */
export function pictureType(base64: string): string {
  if (base64.startsWith('/9j/')) return 'jpg';
  if (base64.startsWith('R0lGOD')) return 'gif';
  if (base64.startsWith('UklGR')) return 'webp';
  // HEIC: a box size, then "ftyp" and a brand (heic, heix, hevc, mif1); bytes 6-11 sit at base64 places 8-15.
  if (['eXBoZWlj', 'eXBoZWl4', 'eXBoZXZj', 'eXBtaWYx'].includes(base64.slice(8, 16))) return 'heic';
  return 'png';
}

/** Replaces everything on the phone with the backup in one step. Throws (and changes nothing) when it cannot. The
 *  backup's counted sends are part of that one save (the book's file holds a copy), so a restore that reports success
 *  never leaves them only in memory. */
// The restore in progress, if any: a send waiting on the keychain checks which book it is in only once it has landed
// or failed (a failed restore leaves the live book in place).
let restoreWait: Promise<void> | null = null;
export const restoreSettled = (): Promise<void> => restoreWait ?? Promise.resolve();

export function restore(c: Contents): Promise<void> {
  if (restoreWait) return Promise.reject(new AppError('A backup is already being restored.'));
  const run = restoreBook(c);
  const wait = run.then(
    () => undefined,
    () => undefined,
  );
  restoreWait = wait;
  void wait.then(() => {
    if (restoreWait === wait) restoreWait = null;
  });
  return run;
}

export const RESTORE_CHANGES_UNSAVED =
  'Your data changed while the backup was being restored, and the phone could not save your changes over it yet. Keep Plainbill open, free up some space, then tap Try again on the warning.';

async function restoreBook(c: Contents): Promise<void> {
  if (unarchived !== null) {
    const original = unarchived;
    await within(keepOriginal(original));
    if (unarchived === original) unarchived = null;
  }
  const requested = state.data;
  const era = state.era;
  const old = requested.business.logo;
  const ext = c.logo ? pictureType(c.logo) : 'png';
  const logo = c.logo ? await saveLogo(c.logo, ext) : null;
  if (writing) await writing;
  const discardLogo = () => {
    if (!logo || logo === state.data.business.logo) return;
    obsoleteLogos.add(logo);
    retryLogoCleanup();
  };
  const stale = () => new AppError('Your data changed while the backup was preparing. Review it and try again.');
  if (state.data !== requested || state.era !== era) {
    discardLogo();
    throw stale();
  }
  const data = restored(requested, c, logo);
  const sent = sends.merge(state.sent, c.sent);
  const hadOwed = owedTimer !== null || state.saveWaiting || state.saveFailed;
  const wasLocked = state.loadFailed;
  loadVersion++;
  startOwing();
  try {
    restoringWrite = writeBook(data, sent);
    await restoringWrite;
  } catch {
    if (!hadOwed && state.data === requested) saved();
    discardLogo();
    throw new AppError('The phone could not save the restored data. Free up some space and try again.');
  } finally {
    restoringWrite = null;
  }
  if (!wasLocked && state.data !== requested) {
    await saveNow();
    // The backup reached the phone but the changes made meanwhile could not be written back over it yet: say so
    // plainly, never that nothing was restored; the save warning stays up and keeps trying (Codex 1.0.3 read). Its
    // logo stays until then, as the file on the phone still names it.
    if (state.saveFailed) throw new AppError(RESTORE_CHANGES_UNSAVED);
    discardLogo();
    throw stale();
  }
  const merged = sends.merge(sent, state.sent);
  const changedCount = merged.length !== state.sent.length || merged.some((k, n) => k !== state.sent[n]);
  const business = wasLocked && requested !== state.data ? { ...data.business, ...lockedBusiness, logo } : data.business;
  failedData = null;
  lockedBusiness = {};
  if (noted && sent.includes(noted.key)) noted = null;
  if (old && old !== logo) obsoleteLogos.add(old);
  if (timer) clearTimeout(timer);
  timer = null;
  clearOlderCopy?.(DATA_FILE);
  set({ data: { ...data, business }, sent: merged, loadFailed: false, repaired: 0, olderCopy: false, era: era + 1 });
  affected = 0;
  repairStamp = '';
  if (recorded || wasLocked) {
    try {
      await within(writeText(DAMAGE, ''));
      recorded = '';
    } catch {
      // A later save retries the clear. Until then a restart errs on the side of warning.
    }
  }
  if (business !== data.business || merged.length !== sent.length || merged.some((k, n) => k !== sent[n])) await saveNow();
  else saved();
  if (sentUnsaved || changedCount) {
    sentUnsaved = true;
    await within(writeSent()).catch(() => undefined);
  }
}

/** Tests only. */
export function _reset(data?: Data) {
  started = false;
  loading = null;
  loadVersion++;
  failedData = null;
  lockedBusiness = {};
  if (timer) clearTimeout(timer);
  timer = null;
  if (owedTimer) clearTimeout(owedTimer);
  owedTimer = null;
  noted = null;
  sentUnsaved = false;
  obsoleteLogos.clear();
  set({ data: data ?? empty(), sent: [], loadFailed: false, saveFailed: false, saveWaiting: false, allowanceUnread: false, cleanupFailed: false, repaired: 0, olderCopy: false, ready: false, era: 0 });
}
