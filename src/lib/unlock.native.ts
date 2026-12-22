// Unlimited on the phone: one non-consumable purchase through Apple's own sheet (StoreKit 2). No account, no server.
// The phone remembers the unlock in the keychain so it works offline from the first frame; StoreKit is the truth.
import type * as IAP from 'expo-iap';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { readSecret, readText, writeSecret, writeText } from './storage';
import { SKU, type RestoreResult, type UnlockState } from './unlock-common';
import { purchaseWords } from './error-words';

export { PRIVACY, SITE, SKU, type RestoreResult, type UnlockState } from './unlock-common';

let iap: typeof IAP | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  iap = require('expo-iap');
} catch {}

const CACHE_KEY = 'unlimited';
const CACHE_FILE = 'unlimited.flag';
const validCache = (raw: string) => /^[01](?::\d{1,15})?$/.test(raw.trim());
let state: UnlockState = { status: 'checking', price: null, product: 'loading', busy: false, error: null };
const listeners = new Set<() => void>();

function set(next: Partial<UnlockState>) {
  state = { ...state, ...next };
  listeners.forEach(l => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useUnlock() {
  const s = useSyncExternalStore(subscribe, () => state, () => state);
  return { ...s, unlimited: s.status === 'owned' };
}

/** Tests only: the current state without React. */
export const _state = () => state;

export function isUnlimited() {
  return state.status === 'owned';
}

// The unlock is remembered twice, in the keychain and in a small file, so one store refusing its write never costs a
// paid owner Unlimited at the next offline start. Each copy says when it was written ("1:<ms>"): at start the newest
// wins, so a refund written to one copy is never undone by an older "owned" in the other (APP-CHECKLIST rule 43bq).
// A copy that did not take is written again, with its first time, at the next check. Writes run one at a time.
let unremembered: string | null = null;
let keyWrites: Promise<unknown> = Promise.resolve();
let fileWrites: Promise<unknown> = Promise.resolve();
// Rule 43cm: each answer is stamped after the newest one seen, so a clock set back can never make a refund look
// older than the "owned" it replaces.
let lastStamp = 0;
function remember(v: '1' | '0') {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  return write(`${v}:${lastStamp}`);
}
const stampOf = (c: unknown) => {
  const m = typeof c === 'string' ? /^[01]:(\d{1,15})$/.exec(c.trim()) : null;
  return m ? Number(m[1]) : 0;
};
function write(entry: string) {
  unremembered = entry;
  const key = keyWrites.then(() => writeSecret(CACHE_KEY, entry)).catch(() => false);
  const file = fileWrites.then(() => writeText(CACHE_FILE, entry, validCache)).then(() => true, () => false);
  keyWrites = key;
  fileWrites = file;
  void Promise.all([key, file]).then(([a, b]) => {
    if (a && b && unremembered === entry) unremembered = null;
  });
  // A stuck entry in one queue must never block confirmation from the other copy.
  return new Promise<boolean>(resolve => {
    let failures = 0;
    const saved = (ok: boolean) => {
      if (ok || ++failures === 2) resolve(ok);
    };
    void soon(key, false).then(saved);
    void soon(file, false).then(saved);
  });
}

/** The newer of the two copies' answers ("1", "0"), or null when neither reads. Copies from before the time was kept
 *  count as oldest; between two of those, "owned" wins (StoreKit's own answer follows and corrects it). */
export function newestCopy(...copies: unknown[]): '1' | '0' | null {
  let best: { v: '1' | '0'; t: number } | null = null;
  for (const c of copies) {
    const m = typeof c === 'string' ? /^([01])(?::(\d{1,15}))?$/.exec(c.trim()) : null;
    if (!m) continue;
    const e = { v: m[1] as '1' | '0', t: m[2] ? Number(m[2]) : 0 };
    if (!best || e.t > best.t || (e.t === best.t && e.v === '1')) best = e;
  }
  return best?.v ?? null;
}

/** Tests only: the answer ("1", "0") one of the two copies has not taken yet. */
export const _unremembered = () => (unremembered ? (unremembered[0] as '1' | '0') : null);

// True once StoreKit itself has said owned or not this session: from then on a late cached copy never changes access.
let verdict: boolean | null = null;
let possiblyOwned = true;
let verdictVersion = 0;

function grant(kit: typeof IAP, purchases: IAP.Purchase[], newest = true) {
  verdict = true;
  verdictVersion++;
  possiblyOwned = true;
  zeroWritten = false;
  // A "not owned" still waiting on a launch read is out of date now (Codex 1.0.3 re-read).
  zeroOwed = false;
  // An older check that found it leaves a newer one, still out, free to answer.
  if (newest) changes++;
  set({ status: 'owned', busy: !!restoring, error: null });
  return remember('1').then(async saved => {
    if (!saved || verdict !== true) return;
    await soon(Promise.all(purchases.map(purchase =>
      kit.finishTransaction({ purchase, isConsumable: false }).catch(() => undefined),
    )), null);
  });
}

function notOwned() {
  reported = null;
  const needsRecord = possiblyOwned;
  verdict = false;
  verdictVersion++;
  possiblyOwned = false;
  if (state.status !== 'waiting') set({ status: 'free' });
  // A failed launch read can conceal an owned record, even when the UI already shows Free.
  if (!needsRecord) return;
  // A saved copy still being read at launch is not written over yet: a paid record that turns up late is checked with
  // the store once more first, so one empty StoreKit answer never wipes a buyer's offline unlock (Codex 1.0.3 read).
  if (readsOut) {
    zeroOwed = true;
    return;
  }
  // APP-CHECKLIST 43bu as amended by 43gm: a copy that could not be read may hold the purchase, and a stamped "0" would
  // outrank it at every later offline launch. "Not owned" is shown, and recorded at the first check after it reads.
  if (unreadCopy) { zeroUnrecorded = true; return; }
  zeroUnrecorded = false;
  zeroWritten = true;
  return remember('0');
}

// True while a launch read of the saved copies is still out (up to LATE_READ_MS); zeroOwed: a "not owned" waits on it.
let readsOut = false;
let zeroOwed = false;
let unreadCopy = false; // a launch read of a saved copy failed (not merely slow)
// A "not owned" was shown but not recorded because a copy could not be read: a paid copy that answers later is checked
// with the store again, never overwritten by that answer (Codex 1.0.3 re-read 2).
let zeroUnrecorded = false;
// The "not owned" verdict was actually written. Only a written verdict is written again over a late copy that disagrees:
// one that was rechecked with the store (or never recorded) never overwrites a paid copy (Codex 1.0.3 re-read 3).
let zeroWritten = false;
const LATE_READ_MS = 8000;
function settleOwed(late: '1' | '0' | null) {
  if (!zeroOwed) return;
  zeroOwed = false;
  if (late === '1' && iap) {
    possiblyOwned = true;
    // A store that cannot be asked again leaves the payer unlocked for this session too, as an offline launch would.
    void checkAgain(iap).then(answered => {
      if (!answered && verdict === false && !zeroOwed) set({ status: 'owned' });
    });
  } else if (!unreadCopy) { zeroWritten = true; void remember('0'); }
  else zeroUnrecorded = true;
}

const NO_STORE = "Couldn't reach the App Store. Check your connection and try again.";
/** Rule 43ht: said for every failure that isn't the connection, never Apple's raw text. */
const BUY_FAILED = "The purchase didn't go through. Try again in a moment. If you have already paid, tap Restore purchase.";
const ASK_TO_BUY = 'Waiting for approval. Unlimited unlocks as soon as the purchase is approved.';

/** Rule 43cb: a purchase Apple has revoked (refunded, family sharing ended) or one still waiting never counts as owned,
 *  in the purchase list and the live listener alike. */
const counts = (p: { productId: string; revocationDateIOS?: number | null; purchaseState?: string }) =>
  p.productId === SKU && p.revocationDateIOS == null && p.purchaseState !== 'pending';

let waitVersion = 0;
function waiting() {
  if (isUnlimited()) return;
  changes++;
  waitVersion++;
  set({ status: 'waiting', busy: !!restoring, error: ASK_TO_BUY });
}

function failure(kit: typeof IAP, e: { code?: string; message?: string } | undefined, run: number) {
  if (e?.code === kit.ErrorCode.DeferredPayment || e?.code === kit.ErrorCode.Pending) return waiting();
  if (run !== buyRun || restoring || !state.busy || isUnlimited()) return;
  set({ busy: false, error: e?.code === kit.ErrorCode.UserCancelled ? null : purchaseWords(e, NO_STORE, BUY_FAILED) });
}

// An update can reach us before the active list catches up. Only the same transaction's
// revocation, or its absence after a successful account sync, can disprove it.
let reported: IAP.Purchase | null = null;
async function takenBack(p: IAP.Purchase, synced: boolean) {
  if (!iap) return false;
  try {
    const all = await soon(iap.getAvailablePurchases({ onlyIncludeActiveItemsIOS: false }), null);
    if (!all || all.some(counts)) return false;
    const mine = all.find(t => t.productId === SKU && t.id === p.id);
    return mine ? 'revocationDateIOS' in mine && mine.revocationDateIOS != null : synced;
  } catch {
    return false;
  }
}

async function owns(synced = false): Promise<IAP.Purchase[] | null> {
  if (!iap) return null;
  try {
    const list = (await iap.getAvailablePurchases({ onlyIncludeActiveItemsIOS: true })).filter(counts);
    const mine = reported;
    if (list.length || !mine) return list;
    return await takenBack(mine, synced) ? [] : [mine];
  } catch {
    return null;
  }
}

// Each lookup and accepted verdict outdates an earlier "not owned" (rule 41b). An earlier "owned" is outdated only by a
// newer answer, never by a newer check that has not answered or could not reach the store: a payer is never locked out
// by a check that merely started. When a newer "not owned" did land, the store is asked again (rule 43dq).
let changes = 0;
let appEpoch = 0;
let buyRun = 0;
let openBuys = 0;
let crossed = false;
let gaveUp = false;
let sheetRun = 0;
export const BUY_MS = 60_000;
let buyTimer: ReturnType<typeof setTimeout> | undefined;

function armBuyTimer() {
  const app = AppState;
  clearTimeout(buyTimer);
  buyTimer = setTimeout(() => {
    if (!state.busy || restoring || app.currentState !== 'active') return;
    buyRun++;
    gaveUp = true;
    set({ busy: false });
    void refresh();
  }, BUY_MS);
  (buyTimer as { unref?: () => void }).unref?.();
}

/** False when the store could not answer. */
async function checkAgain(kit: typeof IAP): Promise<boolean> {
  const seen = ++changes;
  const before = verdictVersion;
  const current = await soon(owns(), null);
  if (!current) return false;
  if (seen === changes) {
    if (current.length) await grant(kit, current);
    else await notOwned();
  } else if (current.length && before === verdictVersion) await grant(kit, current, false);
  return true;
}

/** Applies "owned" from a check begun at [seen], when [before] was the newest verdict. */
async function settle(kit: typeof IAP, found: IAP.Purchase[], seen: number, before: number) {
  if (before !== verdictVersion && verdict === false) await checkAgain(kit);
  else await grant(kit, found, seen === changes);
}

export async function refresh() {
  if (unremembered) void write(unremembered);
  const seen = ++changes;
  const before = verdictVersion;
  const found = (await connect()) && iap ? await owns() : null;
  if (found?.length && iap) return settle(iap, found, seen, before);
  if (seen !== changes) return;
  if (found) return void (await notOwned());
  if (state.status === 'checking') set({ status: 'free' });
}

// One shared connection attempt: buy, restore and the price all wait for it. A failed attempt can be retried.
let connecting: Promise<boolean> | null = null;
let listening = false;

/** Registers the store listeners once. False when the store module refused them (its native half is missing). */
function listen(kit: typeof IAP): boolean {
  if (listening) return true;
  // Rule 42w: if the second listener fails after the first took, the first is taken back, so each retry starts clean
  // instead of adding another purchase listener (one purchase would then be handled twice).
  let bought: { remove(): void } | undefined;
  try {
    bought = kit.purchaseUpdatedListener(async p => {
      if (p.productId !== SKU) return;
      if (p.purchaseState === 'pending') return waiting();
      if (!counts(p)) {
        if (reported?.id === p.id) reported = null;
        return refresh();
      }
      reported = p;
      const saved = grant(kit, [p]);
      const version = verdictVersion;
      const gone = await takenBack(p, false);
      if (gone && version === verdictVersion && reported === p) {
        changes++;
        await notOwned();
      }
      await saved;
    });
    kit.purchaseErrorListener(e => {
      // Untagged failures become ambiguous once two requests overlap.
      if (e.code === kit.ErrorCode.DeferredPayment || e.code === kit.ErrorCode.Pending) return waiting();
      if (!crossed && sheetRun === buyRun && sheetRun) failure(kit, e, sheetRun);
    });
  } catch {
    try {
      bought?.remove();
    } catch {}
    return false;
  }
  listening = true;
  AppState.addEventListener('change', s => {
    appEpoch++;
    if (s !== 'active') return;
    if (state.busy && !restoring) armBuyTimer();
    void refresh();
    // The price is asked again on every return too, so a price Apple changed meanwhile is the one shown.
    void loadPrice();
  });
  return true;
}

function connect(): Promise<boolean> {
  const kit = iap;
  if (!kit) return Promise.resolve(false);
  if (!connecting) {
    const attempt = (async () => {
      try {
        // A store that refuses its listeners counts as no store (never a connection that stays broken for good).
        return listen(kit) && (await kit.initConnection()) !== false;
      } catch {
        return false;
      }
    })();
    connecting = soon(attempt, false);
    const active = connecting;
    // A failed connection is not remembered: the next tap tries again. Forgotten only once it is stored, since a
    // failure with nothing to wait for finishes before the line above runs.
    void active.then(ok => {
      if (!ok && connecting === active) connecting = null;
    });
  }
  return connecting;
}

/** [p]'s answer, or [fallback] when it fails or has not answered within [ms]. */
function soon<T, F>(p: Promise<T>, fallback: F, ms = 3000): Promise<T | F> {
  return new Promise<T | F>(res => {
    const t = setTimeout(() => res(fallback), ms);
    (t as { unref?: () => void }).unref?.();
    p.then(
      v => {
        clearTimeout(t);
        res(v);
      },
      () => {
        clearTimeout(t);
        res(fallback);
      },
    );
  });
}

let startedOnce = false;
export async function startUnlock() {
  if (startedOnce) return;
  startedOnce = true;
  // The remembered answer only fills the gap before the first check; anything newer wins. Of the two copies the one
  // written last counts: StoreKit's own answer follows and corrects it.
  // Each copy gets a short time to answer: one that never does is skipped, so the StoreKit check always starts. One
  // that answers later still counts, newest first, until StoreKit itself answers (a late refund record locks again).
  readsOut = true;
  const keptP = readSecret(CACHE_KEY).catch(() => undefined);
  const fileP = readText(CACHE_FILE, validCache).catch(() => undefined);
  const [kept, file] = await Promise.all([soon(keptP, undefined), soon(fileP, undefined)]);
  lastStamp = Math.max(lastStamp, stampOf(kept), stampOf(file));
  if (verdict === null) {
    possiblyOwned = kept !== null || file !== null;
    if (newestCopy(kept, file) === '1') set({ status: 'owned' });
  }
  if (kept !== undefined && file !== undefined) readsOut = false;
  else {
    const both = Promise.all([keptP, fileP]);
    // Each copy is noted as it answers, so one that answers is used even while the other never does.
    let lateKept: unknown = kept;
    let lateFile: unknown = file;
    void keptP.then(v => (lateKept = v));
    void fileP.then(v => (lateFile = v));
    // A read that never answers stops holding back a "not owned" after LATE_READ_MS.
    void soon(both, null, LATE_READ_MS).then(r => {
      if (r !== null) return;
      readsOut = false;
      unreadCopy = lateKept === undefined || lateFile === undefined;
      const v = newestCopy(lateKept, lateFile);
      if (zeroOwed) return settleOwed(v);
      // No store answer yet (offline): a paid record that answered late counts even while the other copy never does.
      if (verdict === null && v === '1' && state.status !== 'owned') set({ status: 'owned' });
    });
    void both.then(([k, f]) => {
      readsOut = false;
      unreadCopy = k === undefined || f === undefined;
      const later = Math.max(stampOf(k), stampOf(f));
      const supersedesWrite = later > lastStamp;
      lastStamp = Math.max(lastStamp, stampOf(k), stampOf(f));
      const v = newestCopy(k, f);
      if (zeroOwed) return settleOwed(v);
      if (verdict === false && zeroUnrecorded && v === '1') {
        zeroUnrecorded = false;
        zeroOwed = true;
        return settleOwed(v);
      }
      if (verdict !== null) {
        if (supersedesWrite && v !== null && (v === '1') !== verdict && (verdict || zeroWritten)) void remember(verdict ? '1' : '0');
        return;
      }
      if (v === '1' && state.status !== 'owned') set({ status: 'owned' });
      if (v === '0' && state.status === 'owned') set({ status: 'free' });
    });
  }
  await refresh();
  if (!priceAsks) await loadPrice();
}

let priceAsks = 0;
export async function loadPrice() {
  const ask = ++priceAsks;
  const failed = () => {
    if (ask === priceAsks) set({ price: null, product: 'failed' });
  };
  set({ price: null, product: 'loading' });
  if (!(await connect()) || !iap) return failed();
  try {
    const found = ((await iap.fetchProducts({ skus: [SKU], type: 'in-app' })) ?? []) as { id: string; displayPrice: string }[];
    const p = found.find(f => f.id === SKU);
    if (ask !== priceAsks) return;
    if (!p?.displayPrice) return failed();
    set({ price: p.displayPrice, product: 'ready' });
  } catch {
    failed();
  }
}

export async function buy() {
  if (state.busy || isUnlimited() || state.status === 'waiting') return;
  if (state.product === 'failed') {
    set({ error: null });
    await loadPrice();
    if (state.price === null) set({ error: NO_STORE });
    return;
  }
  if (state.product !== 'ready') return;
  const ask = priceAsks;
  const foreground = appEpoch;
  const run = ++buyRun;
  armBuyTimer();
  set({ busy: true, error: null });
  if (!(await connect()) || !iap) {
    if (run === buyRun && state.busy) set({ busy: false, error: NO_STORE });
    return;
  }
  if (run !== buyRun || !state.busy) return;
  // Rule 43l: asked again at the moment of buying. An account that already owns it is unlocked, never charged
  // twice, and a person who has left the app gets no purchase sheet in the background.
  const seen = ++changes;
  const before = verdictVersion;
  const found = await owns();
  if (run !== buyRun || !state.busy) return;
  if (found?.length) {
    await settle(iap, found, seen, before);
    if (run === buyRun) set({ busy: false });
    return;
  }
  if (seen !== changes || ask !== priceAsks || isUnlimited() || AppState.currentState !== 'active' || foreground !== appEpoch) {
    set({ busy: false });
    return;
  }
  sheetRun = run;
  crossed = gaveUp || openBuys > 0;
  openBuys++;
  try {
    await iap.requestPurchase({ request: { apple: { sku: SKU } }, type: 'in-app' });
  } catch (e) {
    failure(iap, e as { code?: string; message?: string }, run);
  } finally {
    openBuys--;
  }
}

/** Restore: asks Apple to sync this account's purchases, then checks again. */
let restoring: Promise<RestoreResult> | null = null;
export function restore(): Promise<RestoreResult> {
  // A second tap while the first is still asking Apple gets the same answer, never a false "none found".
  if (!restoring) {
    buyRun++;
    restoring = doRestore().finally(() => {
      restoring = null;
      set({ busy: false });
    });
  }
  return restoring;
}

async function doRestore(): Promise<RestoreResult> {
  set({ busy: true, error: state.status === 'waiting' ? ASK_TO_BUY : null });
  ++changes;
  const atSync = reported;
  const waitAtStart = waitVersion;
  if (!(await connect()) || !iap) return 'failed';
  let synced = true;
  try {
    synced = await soon(iap.restorePurchases().then(() => true), false, 60_000);
  } catch {
    synced = false;
  }
  const seen = ++changes;
  const before = verdictVersion;
  const found = await soon(owns(synced && atSync === reported), null, 10_000);
  if (found?.length) {
    await settle(iap, found, seen, before);
    return isUnlimited() ? 'restored' : 'failed';
  }
  if (synced && found && state.status === 'waiting' && waitAtStart === waitVersion) {
    set({ status: 'free', error: null });
    if (seen !== changes) return 'none';
  }
  if (seen !== changes) {
    if (found && isUnlimited()) await checkAgain(iap);
    return isUnlimited() ? 'restored' : 'failed';
  }
  if (found) await notOwned();
  if (state.status === 'waiting') return 'failed';
  return isUnlimited() ? 'restored' : found && synced ? 'none' : 'failed';
}

export function clearError() {
  if (state.status !== 'waiting') set({ error: null });
}
