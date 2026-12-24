// The data, in the same shape as Android Plainbill's backup file, so a backup moves between the two apps.
import { totals, type Totals } from './money';
import { Est } from './words';

export type Kind = 'INV' | 'EST';
export type Status = 'DRAFT' | 'SENT' | 'PAID' | 'CONVERTED';

export type Business = {
  name: string;
  address: string;
  email: string;
  phone: string;
  /** VAT number (UK/IE), ABN (AU), GST number (NZ) or other tax ID, printed under the business details; '' for none. */
  taxId: string;
  currency: string;
  defaultTaxRate: number;
  paymentNotes: string;
  lastInvoiceNo: number;
  lastEstimateNo: number;
  /** File name of the logo in the documents folder (phone) or a data URI (browser preview); null for none. */
  logo: string | null;
};

export type Client = { id: number; name: string; email: string; phone: string; address: string };

export type Doc = {
  id: number;
  kind: Kind;
  number: string;
  clientId: number | null;
  /** Days since 1970-01-01, in the phone's local calendar. */
  issueDay: number;
  dueDay: number | null;
  status: Status;
  /** Thousandths of a percent: 8.875% = 8875. */
  taxRate: number;
  discountRate: number;
  notes: string;
  fromEstimateId: number | null;
  updatedAt: number;
  currency: string;
  snapName: string;
  snapEmail: string;
  snapPhone: string;
  snapAddress: string;
  /** Saved by 1.0.1, which rounded every amount to the cent (1.0.2 rounds to the currency's smallest coin, whole yen).
   *  Kept so an update never changes the amount on an invoice already issued; a copy made as new work drops it. */
  centRound?: true;
};

/** The currency its amounts are rounded in: none (to the cent) for a document 1.0.1 saved. */
export function roundingOf(d: Pick<Doc, 'currency' | 'centRound'>): string | undefined {
  return d.centRound ? undefined : d.currency;
}

export type Review = true | 'price' | 'qty';

/** What is still to check after the price and/or quantity were typed again; undefined once nothing is. */
export function reviewLeft(r: Review | undefined, price: boolean, qty: boolean): Review | undefined {
  if (!r) return undefined;
  const p = (r === true || r === 'price') && !price;
  const q = (r === true || r === 'qty') && !qty;
  return p && q ? true : p ? 'price' : q ? 'qty' : undefined;
}

export type Item = {
  id: number;
  docId: number;
  position: number;
  description: string;
  qtyMilli: number;
  unitCents: number;
  /** Set when a damaged file lost this line's price ('price'), quantity ('qty') or both (true): shown as "check this
   *  line", never sent as is. Each part is settled only by typing that number again. */
  review?: Review;
};

/** lastId: the highest id ever handed out, so an id is never given to a second record after a delete. Kept in the
 *  phone's own file only (not in backups); older files without it start from their highest id. */
export type Data = { business: Business; clients: Client[]; docs: Doc[]; items: Item[]; lastId?: number };

export const PREFIX: Record<Kind, string> = { INV: 'INV-', EST: 'EST-' };
export const MAX_NO = 999_999_999;
export const MIN_DAY = Date.UTC(1900, 0, 1) / 86_400_000;
export const MAX_DAY = Date.UTC(2200, 11, 31) / 86_400_000;

export function emptyBusiness(currency = 'USD'): Business {
  return {
    name: '',
    address: '',
    email: '',
    phone: '',
    taxId: '',
    currency,
    defaultTaxRate: 0,
    paymentNotes: '',
    lastInvoiceNo: 0,
    lastEstimateNo: 0,
    logo: null,
  };
}

// ---- days ----

export function dayOf(d: Date): number {
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
}

export function dateOfDay(day: number): Date {
  const u = new Date(day * 86_400_000);
  return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate());
}

/** "2026-11-06" */
export function isoDay(day: number): string {
  return new Date(day * 86_400_000).toISOString().slice(0, 10);
}

export function showDay(day: number, locale?: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { calendar: 'gregory', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
      new Date(day * 86_400_000),
    );
  } catch {
    return isoDay(day);
  }
}

// ---- numbering ----

/** The number part of "INV-0042", when the label has that prefix and digits only after it. */
export function numberPart(label: string, prefix: string): number | null {
  if (!label.startsWith(prefix)) return null;
  const rest = label.slice(prefix.length);
  if (!/^\d{1,9}$/.test(rest)) return null;
  return Number(rest);
}

export function label(prefix: string, n: number): string {
  return prefix + String(n).padStart(4, '0');
}

/** One past the highest number used so far, or past the last one handed out, whichever is higher. Null when that
 *  would pass the highest number Plainbill keeps: never a number some document already has. */
export function nextNumber(kind: Kind, docs: readonly Doc[], lastIssued: number): number | null {
  let top = lastIssued;
  for (const d of docs) {
    if (d.kind !== kind) continue;
    const n = numberPart(d.number, PREFIX[kind]);
    if (n != null && n > top) top = n;
  }
  return top < MAX_NO ? top + 1 : null;
}

// ---- reading a document ----

export function title(kind: Kind): string {
  return kind === 'INV' ? 'Invoice' : Est;
}

export function itemsOf(items: readonly Item[], docId: number): Item[] {
  return items.filter(i => i.docId === docId).sort((a, b) => a.position - b.position || a.id - b.id);
}

/** Lines grouped by document in one pass, so a list of thousands of documents does not scan every line for each. */
export function linesByDoc(items: readonly Item[]): Map<number, Item[]> {
  const byDoc = new Map<number, Item[]>();
  for (const i of items) {
    const list = byDoc.get(i.docId);
    if (list) list.push(i);
    else byDoc.set(i.docId, [i]);
  }
  return byDoc;
}

export function docTotals(doc: Doc, items: readonly Item[]): Totals {
  return totals(itemsOf(items, doc.id), doc.discountRate, doc.taxRate, roundingOf(doc));
}

/** A line that says nothing: no words and no price. Left off the PDF. */
export function blankLine(i: Pick<Item, 'description' | 'unitCents'>): boolean {
  return !i.description.trim() && i.unitCents === 0;
}

/** Nothing written on it yet: every line blank, and no notes but the payment details every new invoice starts with. */
export function nothingOn(doc: Doc, items: readonly Item[], b: Pick<Business, 'paymentNotes'>): boolean {
  const notes = doc.notes.trim();
  return items.every(i => i.docId !== doc.id || (blankLine(i) && !i.review)) && (!notes || notes === b.paymentNotes.trim());
}

export type Who = { name: string; email: string; phone: string; address: string };

const snapOf = (d: Doc): Who => ({ name: d.snapName, email: d.snapEmail, phone: d.snapPhone, address: d.snapAddress });

/** Once sent, a document shows the client as they were then; a draft shows the client as they are now. */
export function shownClient(doc: Doc, clients: readonly Client[]): Who | null {
  const live = doc.clientId == null ? undefined : clients.find(c => c.id === doc.clientId);
  const snap = doc.snapName.trim() || doc.snapEmail.trim() || doc.snapAddress.trim() || doc.snapPhone.trim() ? snapOf(doc) : null;
  if (doc.status !== 'DRAFT') return snap ?? live ?? null;
  return live ?? snap;
}

export function issued(doc: Doc): boolean {
  return doc.status !== 'DRAFT';
}

export function statusWord(doc: Doc): string {
  switch (doc.status) {
    case 'DRAFT':
      return 'Draft';
    case 'SENT':
      return 'Sent';
    case 'PAID':
      return 'Paid';
    case 'CONVERTED':
      return 'Turned into invoice';
  }
}

/** A sent invoice past its due date. */
export function overdue(doc: Doc, today: number): boolean {
  return doc.kind === 'INV' && doc.status === 'SENT' && doc.dueDay != null && doc.dueDay < today;
}

/** Rule 43cj: a document screen's link carries the book (the store's restore count) it was opened in, so a screen
 *  left open under a restore shows its document as gone instead of quietly showing another one with the same id. */
export const docLink = (id: number, era: number, fresh = false) => ({ id: String(id), era: String(era), ...(fresh ? { fresh: '1' } : {}) });

/** The book a document screen was opened in; a link made without one counts as the current book [now]. */
export function openedIn(params: unknown, now: number): number {
  const e = (params as { era?: unknown } | undefined)?.era;
  return typeof e === 'string' && /^\d+$/.test(e) ? Number(e) : now;
}
