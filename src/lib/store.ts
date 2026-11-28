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
import { readSecret, readText, writeSecret, writeText } from './storage';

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
  /** How many damaged records were repaired or left out when the data file was read (rule 41); 0 for none. */
  repaired: number;
  /** Goes up on every restore, so screens opened before it know their document may be gone. */
  era: number;
};

const DATA_FILE = 'plainbill.json';
const SENT_KEY = 'sent';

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
  repaired: 0,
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
let pending = false;
let timer: ReturnType<typeof setTimeout> | null = null;

function saveNow(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  if (state.loadFailed) return Promise.resolve();
  pending = true;
  if (writing) return writing;
  writing = (async () => {
    while (pending) {
      pending = false;
      try {
        // The counted free sends ride along in the book's own file as a second copy of the keychain list, so a
        // keychain that refuses a write never loses them at the next start (counts only ever grow: both are merged).
        await writeText(DATA_FILE, JSON.stringify({ v: 1, ...state.data, sent: state.sent }));
        if (state.saveFailed && !pending) set({ saveFailed: false });
      } catch {
        if (!state.saveFailed) set({ saveFailed: true });
        break;
      }
    }
    writing = null;
  })();
  return writing;
}

/** Typing saves a quarter of a second after the last key; leaving the app saves at once. */
function save() {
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

export function retrySave() {
  return saveNow();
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
async function loadBook() {
  const era = state.era;
  let raw: string | null = null;
  try {
    raw = await within(readText(DATA_FILE));
  } catch {
    if (era === state.era) set({ loadFailed: true });
    return;
  }
  if (era !== state.era) return;
  // An empty file is not a fresh start: it fails to parse and locks saving like any damaged file.
  if (raw === null) {
    if (state.loadFailed) set({ loadFailed: false });
    return;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    // Read record by record: one damaged record is repaired or left out, never the reason the rest is hidden.
    const r = repairData(parsed, localCurrency(), dayOf(new Date()));
    if (!r) throw new Error('shape');
    const rawSent = (parsed as { sent?: unknown }).sent;
    const fileSent = sends.sentList(rawSent);
    const sent = sends.merge(state.sent, fileSent);
    // Books from before this list have none: that is not damage. A list that is there but partly unreadable is.
    const sentDamaged = rawSent !== undefined && (!Array.isArray(rawSent) || fileSent.length !== rawSent.length);
    const fixed = r.fixed + (sentDamaged ? 1 : 0);
    if (fixed > 0) {
      // The file as it was is copied aside before anything can be saved over it; if even that fails, nothing is.
      let kept = true;
      try {
        await writeText(DAMAGED_COPY, raw);
      } catch {
        kept = false;
      }
      if (era === state.era) set({ data: r.data, sent, repaired: fixed, loadFailed: !kept });
    } else if (era === state.era) set({ data: r.data, sent, loadFailed: false });
  } catch {
    if (era === state.era) set({ loadFailed: true });
  }
}

// The book as it stood when the could-not-read warning came up: anything typed after it is not saved, and reading the
// file again would replace it, so the screens ask first (editedUnderWarning).
let failedData: Data | null = null;
const noteFailure = () => {
  failedData = state.loadFailed ? state.data : null;
};

/** True when something was changed while the could-not-read warning showed (it is not saved, and Try again drops it). */
export const editedUnderWarning = () => state.loadFailed && failedData !== null && state.data !== failedData;

let loading: Promise<void> | null = null;
/** "Try again" on the could-not-read warning: reads the file again. True once the book is open and saving is back. */
export async function retryLoad(): Promise<boolean> {
  if (!state.loadFailed) return true;
  if (!loading) loading = loadBook().finally(() => (loading = null));
  await loading;
  noteFailure();
  // The book's own copy of the counted sends goes back into the keychain (readSent writes what it lacks).
  if (!state.loadFailed) await readSent();
  return !state.loadFailed;
}

export async function init() {
  if (started) return;
  started = true;
  await loadBook();
  noteFailure();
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
      const keep = [state.data.business.logo, ...(aside?.match(/logo-\d+\.[a-z0-9]+/gi) ?? [])];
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
  commit({ ...state.data, business: { ...state.data.business, ...change } });
}

/** Saves the new logo file, swaps it in and saves; the old file is removed only once that save is on the phone. */
/** True once the new logo is saved on the phone; false when the save failed (the banner says so and it is retried). */
export async function setLogo(base64: string | null, ext = 'png'): Promise<boolean> {
  const old = state.data.business.logo;
  const name = base64 ? await saveLogo(base64, ext) : null;
  commit({ ...state.data, business: { ...state.data.business, logo: name } });
  const saved = await flush();
  if (saved && old && old !== name) deleteLogo(old);
  return saved;
}

// ---- free sends ----
export function canSend(number: string, unlocked: boolean, now = new Date()): boolean {
  return sends.canSend(state.sent, unlocked, now, number);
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
  if (state.sent.includes(key)) set({ sent: state.sent.filter(k => k !== key) });
  // Nothing is left for the keychain to take unless something already was.
  if (noted?.key === key) sentUnsaved = noted.wasUnsaved;
  noted = null;
}

/** Counts one free send and writes both copies: the keychain and the book's own file. */
export async function countSend(number: string, now = new Date()) {
  if (!noteSend(number, now)) return;
  await Promise.all([writeSent(), saveNow()]);
}

/** False while the keychain's list of counted sends could not be read: a backup made now could leave some out. */
export const sentKnown = () => !sentUnread;

// The whole list is written each time, so a write the keychain refused is repaired by the next one.
let sentUnsaved = false;
let sentUnread = false;
// True while a restore's counted sends are in memory but not yet on disk: they reach the keychain only once it lands.
let restoringSent = false;
async function writeSent() {
  if (restoringSent) {
    sentUnsaved = true;
    return;
  }
  // Never overwrite a list we could not read: it would wipe the months already counted.
  sentUnsaved = sentUnread || !(await writeSecret(SENT_KEY, JSON.stringify(state.sent)));
}

async function readSent() {
  // A keychain that never answers counts as unread (asked again before a send), never as an empty list.
  const raw = await within(readSecret(SENT_KEY)).catch(() => undefined);
  sentUnread = raw === undefined;
  if (sentUnread) return;
  // Sends counted while the keychain was unreadable, and the copy in the book's own file, are kept alongside what it
  // holds; when the keychain lacks any of them it is written again.
  const held = sends.parseSent(raw ?? null);
  const sent = sends.merge(held, state.sent);
  set({ sent });
  if (sent.length !== held.length || sent.some(k => !held.includes(k))) await writeSent();
}

/** Before a send: a keychain that could not be read at start is asked again, and an unsaved count is written again. */
export async function reloadSentIfNeeded() {
  if (sentUnread) await readSent();
  if (sentUnsaved) await writeSent();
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
// or failed (a failed restore puts the old book, and its era, back).
let restoreWait: Promise<void> | null = null;
export const restoreSettled = (): Promise<void> => restoreWait ?? Promise.resolve();

export function restore(c: Contents): Promise<void> {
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

async function restoreBook(c: Contents): Promise<void> {
  const old = state.data.business.logo;
  const ext = c.logo ? pictureType(c.logo) : 'png';
  const logo = c.logo ? await saveLogo(c.logo, ext) : null;
  const before = state.data;
  const wasFailed = state.loadFailed;
  const wasSaveFailed = state.saveFailed;
  const wasRepaired = state.repaired;
  const wasEra = state.era;
  const wasSent = state.sent;
  // Counts only ever grow: the backup's counted invoices are added to this phone's, never put in their place.
  const sent = sends.merge(state.sent, c.sent);
  const added = new Set(sent.filter(k => !wasSent.includes(k)));
  set({ data: restored(state.data, c, logo), sent, loadFailed: false, repaired: 0, era: state.era + 1 });
  restoringSent = true;
  let ok: boolean;
  try {
    ok = await flush();
  } finally {
    restoringSent = false;
  }
  if (!ok) {
    // Could not write it: put things back as they were, and leave the old file alone.
    // The book did not change, so its era goes back too (rule 43r): a send waiting on the share sheet still marks its
    // own invoice sent.
    // The backup's counts go; anything the keychain gave back meanwhile stays.
    const back = sends.merge(wasSent, state.sent.filter(k => !added.has(k)));
    set({ data: before, sent: back, loadFailed: wasFailed, saveFailed: wasSaveFailed, repaired: wasRepaired, era: wasEra });
    if (logo) deleteLogo(logo);
    // What was there before is written again, so the save banner shows only if the phone still holds unsaved work.
    if (!wasFailed) void saveNow();
    throw new Error('The phone could not save the restored data. Free up some space and try again.');
  }
  if (old && old !== logo) deleteLogo(old);
  if (sentUnsaved || added.size > 0 || state.sent.length !== wasSent.length) await writeSent();
}

/** Tests only. */
export function _reset(data?: Data) {
  started = false;
  loading = null;
  failedData = null;
  restoringSent = false;
  if (timer) clearTimeout(timer);
  timer = null;
  state = { ...state, data: data ?? empty(), sent: [], loadFailed: false, saveFailed: false, repaired: 0, ready: false, era: 0 };
}
