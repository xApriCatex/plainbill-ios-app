// A busy guard for buttons that make a record: a double tap (or a shaky tap burst) makes one, not two
// (APP-CHECKLIST rule 40x). Each kind of button has its own key, so "New client" right after "New invoice" still works.
export const BURST_MS = 700;

const last = new Map<string, number>();

/** Runs make() unless the same key ran less than BURST_MS ago; then returns null and makes nothing. */
// Timed on the steady clock (rule 43cm): the phone's clock being changed between two taps never lets both through.
export function oncePerBurst<T>(key: string, make: () => T, now = performance.now()): T | null {
  const t = last.get(key);
  if (t !== undefined && now - t >= 0 && now - t < BURST_MS) return null;
  last.set(key, now);
  return make();
}

/** Tests only. */
export function _resetBursts() {
  last.clear();
}
