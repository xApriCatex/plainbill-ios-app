// Rule 43df: a field shown in red blocks every action that uses its saved value (send, turn into invoice, duplicate,
// mark sent or paid, the spreadsheet and the backup), through this one helper, which also gives the reason. Each open
// screen keeps its own marks, and a screen closing takes them with it.
export const FIX_RED = 'Fix the fields marked in red first.';
export const FIX_RED_BOOK = 'A document still has fields marked in red. Go back and fix them first, then try again.';

const marks = new Map<number, Map<object, Set<string>>>();

export function markInvalid(docId: number, owner: object, key: string, bad: boolean) {
  let byOwner = marks.get(docId);
  if (bad) {
    if (!byOwner) marks.set(docId, (byOwner = new Map()));
    let keys = byOwner.get(owner);
    if (!keys) byOwner.set(owner, (keys = new Set()));
    keys.add(key);
    return;
  }
  const keys = byOwner?.get(owner);
  if (!byOwner || !keys) return;
  keys.delete(key);
  if (!keys.size) byOwner.delete(owner);
  if (!byOwner.size) marks.delete(docId);
}

export function clearInvalid(owner: object) {
  for (const [docId, byOwner] of marks) if (byOwner.delete(owner) && !byOwner.size) marks.delete(docId);
}

/** Why an action on [docId] must wait, or, with no id, why an export of the whole book must; null when nothing is red. */
export function invalidReason(docId?: number): string | null {
  if (docId == null) return marks.size ? FIX_RED_BOOK : null;
  return marks.has(docId) ? FIX_RED : null;
}
