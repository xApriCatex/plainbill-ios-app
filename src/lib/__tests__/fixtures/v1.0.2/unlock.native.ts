// Unlimited on the phone: one non-consumable purchase through Apple's own sheet (StoreKit 2). No account, no server.
// The phone remembers the unlock in the keychain so it works offline from the first frame; StoreKit is the truth.
import type * as IAP from 'expo-iap';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { readSecret, readText, writeSecret, writeText } from './storage';
import { SKU, type RestoreResult, type UnlockState } from './unlock-common';

export { PRIVACY, SITE, SKU, type RestoreResult, type UnlockState } from './unlock-common';

let iap: typeof IAP | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  iap = require('expo-iap');
} catch {}

const CACHE_KEY = 'unlimited';
const CACHE_FILE = 'unlimited.flag';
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
let writes: Promise<unknown> = Promise.resolve();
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
  const run = writes.then(async () => {
    const file = writeText(CACHE_FILE, entry).then(
      () => true,
      () => false,
    );
    const [a, b] = await Promise.all([writeSecret(CACHE_KEY, entry).catch(() => false), file]);
    if (a && b && unremembered === entry) unremembered = null;
  });
  writes = run.catch(() => undefined);
  return run;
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
let answered = false;

function grant() {
  answered = true;
  changes++;
  set({ status: 'owned', busy: false, error: null });
  void remember('1');
}

/** A "not owned" answer from a check started at [seen]: locks again only if nothing changed since (rule 41b). */
function notOwned(seen: number) {
  if (seen !== changes || state.status !== 'owned') return;
  // A refund or revoked family share removes it from the list: only then do we lock again.
  changes++;
  set({ status: 'free' });
  void remember('0');
}

const NO_STORE = "Couldn't reach the App Store. Check your connection and try again.";
const ASK_TO_BUY = 'Waiting for approval. Unlimited unlocks as soon as the purchase is approved.';

/** Rule 43cb: a purchase Apple has revoked (refunded, family sharing ended) or one still waiting never counts as owned,
 *  in the purchase list and the live listener alike. */
const counts = (p: { productId: string; revocationDateIOS?: number | null; purchaseState?: string }) =>
  p.productId === SKU && p.revocationDateIOS == null && p.purchaseState !== 'pending';

/** What the screen says about a failed or paused purchase: nothing for a cancel, plain words for Ask to Buy (a
 *  waiting state that counts as a change, rule 43cc), the store's own words otherwise. */
function failure(kit: typeof IAP, e: { code?: string; message?: string } | undefined): string | null {
  if (e?.code === kit.ErrorCode.UserCancelled) return null;
  if (e?.code === kit.ErrorCode.DeferredPayment || e?.code === kit.ErrorCode.Pending) {
    changes++;
    return ASK_TO_BUY;
  }
  return e?.message || NO_STORE;
}

/** Asks StoreKit whether this Apple account owns Unlimited. True/false, or null when StoreKit could not answer. */
async function owns(): Promise<boolean | null> {
  if (!iap) return null;
  try {
    const owned = (await iap.getAvailablePurchases({ onlyIncludeActiveItemsIOS: true })).filter(p => counts(p));
    // A purchase whose finish failed earlier is finished here; finishing one twice is harmless.
    for (const p of owned) void iap.finishTransaction({ purchase: p, isConsumable: false }).catch(() => undefined);
    return owned.length > 0;
  } catch {
    return null;
  }
}

// Bumped by every paid-access change and every new check (purchase, restore, refresh). An "owned" answer from any
// check always counts: StoreKit saying the account owns it is never wrong in that direction. A "not owned" answer
// (how a refund or revoked family share shows) counts only if nothing changed since that check started, so a late
// or overlapping "not owned" never undoes a newer "owned" (APP-CHECKLIST rule 41b).
let changes = 0;

export async function refresh() {
  if (unremembered) void write(unremembered);
  const seen = ++changes;
  if (!(await connect())) {
    if (state.status === 'checking') set({ status: 'free' });
    return;
  }
  const yes = await owns();
  if (yes !== null) answered = true;
  if (yes) return grant();
  if (seen !== changes) return;
  if (yes === false) notOwned(seen);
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
      if (!counts(p)) return;
      grant();
      try {
        await kit.finishTransaction({ purchase: p, isConsumable: false });
      } catch {}
    });
    kit.purchaseErrorListener(e => set({ busy: false, error: failure(kit, e) }));
  } catch {
    try {
      bought?.remove();
    } catch {}
    return false;
  }
  listening = true;
  AppState.addEventListener('change', s => {
    if (s !== 'active') return;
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
    connecting = attempt;
    // A failed connection is not remembered: the next tap tries again. Forgotten only once it is stored, since a
    // failure with nothing to wait for finishes before the line above runs.
    void attempt.then(ok => {
      if (!ok && connecting === attempt) connecting = null;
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
  const seen = changes;
  // The remembered answer only fills the gap before the first check; anything newer wins. Of the two copies the one
  // written last counts: StoreKit's own answer follows and corrects it.
  // Each copy gets a short time to answer: one that never does is skipped, so the StoreKit check always starts. One
  // that answers later still counts, newest first, until StoreKit itself answers (a late refund record locks again).
  const keptP = readSecret(CACHE_KEY).catch(() => undefined);
  const fileP = readText(CACHE_FILE).catch(() => null);
  const [kept, file] = await Promise.all([soon(keptP, undefined), soon(fileP, null)]);
  lastStamp = Math.max(lastStamp, stampOf(kept), stampOf(file));
  if (newestCopy(kept, file) === '1' && seen === changes) set({ status: 'owned' });
  if (kept === undefined || file === null) {
    void Promise.all([keptP, fileP]).then(([k, f]) => {
      lastStamp = Math.max(lastStamp, stampOf(k), stampOf(f));
      if (answered) return;
      const v = newestCopy(k, f);
      if (v === '1' && state.status !== 'owned') set({ status: 'owned' });
      if (v === '0' && state.status === 'owned') set({ status: 'free' });
    });
  }
  await refresh();
  await loadPrice();
}

// Asked again on every opening of the sheet and every return to the app. Only the newest ask is shown, and one that
// fails keeps the price already known instead of hiding it.
let priceAsks = 0;
// The newest ask the store has answered (with or without the product): an older answer never overrides a newer one,
// and an ask that failed to reach the store never hides an answer that did.
let priceAnswered = 0;
export async function loadPrice() {
  const ask = ++priceAsks;
  const failed = () => {
    if (ask === priceAsks && !state.price) set({ product: 'failed' });
  };
  if (!state.price) set({ product: 'loading' });
  if (!(await connect()) || !iap) return failed();
  try {
    const found = ((await iap.fetchProducts({ skus: [SKU], type: 'in-app' })) ?? []) as { id: string; displayPrice: string }[];
    const p = found.find(f => f.id === SKU);
    if (ask < priceAnswered) return;
    priceAnswered = ask;
    // The store answered without the product (taken off sale, say): the old price goes with Buy, never kept on show.
    if (!p) return set({ price: null, product: 'failed' });
    set({ price: p.displayPrice, product: 'ready' });
  } catch {
    failed();
  }
}

export async function buy() {
  if (state.busy) return;
  set({ busy: true, error: null });
  if (!(await connect()) || !iap) {
    set({ busy: false, error: NO_STORE });
    return;
  }
  // Rule 43l: asked again at the moment of buying. An account that already owns it is unlocked, never charged
  // twice, and a person who has left the app gets no purchase sheet in the background.
  if (await owns()) return grant();
  if (AppState.currentState !== 'active') {
    set({ busy: false });
    return;
  }
  try {
    await iap.requestPurchase({ request: { apple: { sku: SKU } }, type: 'in-app' });
  } catch (e) {
    // Usually also reported by purchaseErrorListener; handled here too so a failure is never silent.
    if (state.status !== 'owned') set({ busy: false, error: failure(iap, e as { code?: string; message?: string }) });
  }
}

/** Restore: asks Apple to sync this account's purchases, then checks again. */
let restoring: Promise<RestoreResult> | null = null;
export function restore(): Promise<RestoreResult> {
  // A second tap while the first is still asking Apple gets the same answer, never a false "none found".
  if (!restoring) restoring = doRestore().finally(() => (restoring = null));
  return restoring;
}

async function doRestore(): Promise<RestoreResult> {
  set({ busy: true, error: null });
  try {
    const seen = ++changes;
    if (!(await connect()) || !iap) return 'failed';
    let synced = true;
    try {
      await iap.restorePurchases();
    } catch {
      synced = false;
    }
    const yes = await owns();
    if (yes !== null) answered = true;
    if (yes) {
      grant();
      return 'restored';
    }
    // A newer change came in meanwhile (a purchase, say): report what is true now.
    if (seen !== changes && isUnlimited()) return 'restored';
    // Apple's "not owned" is applied exactly as a background check applies it, so the message and the plan agree.
    if (yes === false) notOwned(seen);
    // Only say "none found" when Apple actually answered.
    return yes === false && synced && !isUnlimited() ? 'none' : 'failed';
  } finally {
    set({ busy: false });
  }
}

export function clearError() {
  set({ error: null });
}
