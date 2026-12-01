// The free plan: 3 invoices sent a month. Estimates are always free. Sending the same invoice again is free, in any month.
// A send is counted only when the share sheet reports the PDF actually went somewhere.

export const FREE_PER_MONTH = 3;

/** "2026-11" in the phone's own calendar. */
export function monthOf(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/** Keys "2026-11:INV-0004". */
export type Sent = readonly string[];

const EXHAUSTED = '!allowance-exhausted';

export const exhausted = (month: string) => `${month}:${EXHAUSTED}`;

export function sentIn(sent: Sent, month: string): number {
  if (sent.includes(exhausted(month))) return FREE_PER_MONTH;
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

/** "2026-11:INV-0004": a real month (01-12) and an invoice number that is not blank. Anything else would use up a
 *  month's free sends without naming an invoice, so it is never read in. */
export const isSentKey = (k: unknown): k is string => typeof k === 'string' && /^\d{4}-(0[1-9]|1[0-2]):(?=[\s\S]*\S)/.test(k);

/** What the Unlimited sheet says on top. "Used up" only while this month's free sends really are all used: a sheet
 *  left open over the turn of the month stops saying it (it re-renders when the month changes). */
export function paywallTitle(limit: boolean, unlimited: boolean, sent: Sent, now: Date): { title: string; usedUp: boolean } {
  const usedUp = !unlimited && limit && left(sent, now) === 0;
  return { usedUp, title: unlimited ? 'Unlimited is on' : usedUp ? 'This month’s free invoices are used' : 'Plainbill Unlimited' };
}

/** One list from several: each invoice is counted once, in the earliest month it was counted (a resend is free in any
 *  month, so two phones' histories never charge one invoice twice). */
export function merge(...lists: readonly (readonly string[])[]): string[] {
  const first = new Map<string, string>();
  for (const k of lists.flat().slice().sort()) {
    const identity = k.slice(8) === EXHAUSTED ? k : k.slice(8);
    if (!first.has(identity)) first.set(identity, k);
  }
  return [...first.values()];
}

/** The readable keys of a list (anything else gives none). */
export const sentList = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isSentKey) : []);

export function parseSent(raw: string | null): string[] {
  if (!raw) return [];
  try {
    return sentList(JSON.parse(raw));
  } catch {
    return [];
  }
}

/** Preserves readable send identities while detecting any damage to the saved allowance. One invoice under two months
 *  is not damage: the first version counted a resend in a new month again. */
export function inspectSent(v: unknown): { held: string[]; damaged: boolean } {
  const held = Array.isArray(v) ? v.filter((k): k is string => isSentKey(k) && !k.startsWith('0000-')) : [];
  return { held, damaged: !Array.isArray(v) || held.length !== v.length || new Set(held).size !== held.length };
}
