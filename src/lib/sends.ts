// The free plan: 3 invoices sent a month. Estimates are always free. Sending the same invoice again is free, in any month.
// A send is counted only when the share sheet reports the PDF actually went somewhere.

export const FREE_PER_MONTH = 3;

/** "2026-11" in the phone's own calendar. */
export function monthOf(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/** Keys "2026-11:INV-0004". */
export type Sent = readonly string[];

export function sentIn(sent: Sent, month: string): number {
  return sent.filter(k => k.startsWith(`${month}:`)).length;
}

/** True when this invoice number was ever counted: sending it again is free. Nothing is pruned: only free sends are
 *  counted (3 a month at most), so the list stays tiny. */
export function counted(sent: Sent, number: string): boolean {
  return sent.some(k => k.slice(8) === number);
}

export function canSend(sent: Sent, unlocked: boolean, now: Date, number: string): boolean {
  const m = monthOf(now);
  return unlocked || counted(sent, number) || sentIn(sent, m) < FREE_PER_MONTH;
}

export function left(sent: Sent, now: Date): number {
  return Math.max(0, FREE_PER_MONTH - sentIn(sent, monthOf(now)));
}

export function countSend(sent: Sent, now: Date, number: string): string[] {
  const m = monthOf(now);
  if (counted(sent, number)) return [...sent];
  return [...sent, `${m}:${number}`];
}

/** The first day of next month. */
export function refillDate(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth() + 1, 1);
}

export function parseSent(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string' && /^\d{4}-\d{2}:/.test(k)) : [];
  } catch {
    return [];
  }
}
