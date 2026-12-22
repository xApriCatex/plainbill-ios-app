// Every change to the data as a pure function: old data in, new data out. The store saves the result.
// Ported from Android Plainbill's Repo.kt and the editor's view model.
import {
  blankLine,
  label,
  MAX_DAY,
  MIN_DAY,
  nextNumber,
  numberPart,
  PREFIX,
  reviewLeft,
  type Client,
  type Data,
  type Doc,
  type Item,
  type Kind,
  type Status,
} from './model';
import { canBillIn } from './money';
import { AppError } from './error-words';

/** 42s: a due date [days] after [issue], kept inside the dates the file loader reads back (never past 31 Dec 2200). */
export const dueFrom = (issue: number, days: number) => Math.min(MAX_DAY, issue + days);

/** 42s: the dates the loader would keep as they are: both in its range, and the due date not before the issue date. */
const readable = (d: Pick<Doc, 'issueDay' | 'dueDay'>) =>
  d.issueDay >= MIN_DAY &&
  d.issueDay <= MAX_DAY &&
  (d.dueDay == null || (d.dueDay >= d.issueDay && d.dueDay <= MAX_DAY));

/** The highest id ever handed out, in any list. Ids only count up, so a deleted record's id is never reused: a late
 *  answer about an old record (a send finishing, say) can never land on a new one. */
function topId(data: Data): number {
  let top = data.lastId ?? 0;
  for (const rows of [data.docs, data.items, data.clients]) for (const r of rows) if (r.id > top) top = r.id;
  return top;
}

/** A new document keeps its source's money only if Plainbill can bill in it (an old file may hold one it cannot). */
const billable = (code: string, data: Data) => (canBillIn(code) ? code : data.business.currency);

const lastIssued = (data: Data, kind: Kind) => (kind === 'EST' ? data.business.lastEstimateNo : data.business.lastInvoiceNo);

/** False once every number Plainbill can keep for [kind] has been handed out (a new one would repeat one). */
export const numbersLeft = (data: Data, kind: Kind) => nextNumber(kind, data.docs, lastIssued(data, kind)) != null;

export const NUMBERS_FULL =
  'Plainbill has used every document number it can keep (up to 999999999), so a new one would repeat an old number. Your documents are all still here. Contact apricate00@gmail.com for help.';

/** Hands out the next number for [kind] and moves the business counter on; null when there is none left. */
function claim(data: Data, kind: Kind): { number: string; data: Data } | null {
  const est = kind === 'EST';
  const n = nextNumber(kind, data.docs, lastIssued(data, kind));
  if (n == null) return null;
  const business = est ? { ...data.business, lastEstimateNo: n } : { ...data.business, lastInvoiceNo: n };
  return { number: label(PREFIX[kind], n), data: { ...data, business } };
}

/** Rule 43cm: a change is stamped after every earlier one, so "newest first" holds even after the clock was set back. */
function after(data: Data, now: number): number {
  let top = 0;
  for (const d of data.docs) if (d.updatedAt > top) top = d.updatedAt;
  return Math.max(now, top + 1);
}

function copyItems(items: readonly Item[], fromDoc: number, toDoc: number, firstId: number): Item[] {
  let id = firstId;
  return items.filter(i => i.docId === fromDoc).map(i => ({ ...i, description: i.description.trimEnd(), id: id++, docId: toDoc }));
}

/** Throws when no number is left: callers check numbersLeft first (store.createDoc does). */
export function newDoc(data: Data, kind: Kind, today: number, now = Date.now()): { data: Data; id: number } {
  const c = claim(data, kind);
  if (!c) throw new AppError(NUMBERS_FULL);
  const b = c.data.business;
  const id = topId(data) + 1;
  const doc: Doc = {
    id,
    kind,
    number: c.number,
    clientId: null,
    issueDay: today,
    dueDay: kind === 'INV' ? today + 14 : today + 30,
    status: 'DRAFT',
    taxRate: b.defaultTaxRate,
    discountRate: 0,
    notes: kind === 'INV' ? b.paymentNotes : '',
    fromEstimateId: null,
    updatedAt: after(data, now),
    currency: b.currency,
    snapName: '',
    snapEmail: '',
    snapPhone: '',
    snapAddress: '',
  };
  const item: Item = { id: id + 1, docId: id, position: 0, description: '', qtyMilli: 1000, unitCents: 0 };
  return { id, data: { ...c.data, docs: [...data.docs, doc], items: [...data.items, item], lastId: id + 1 } };
}

/** Copies an estimate into a new draft invoice; the estimate stays and is marked turned into an invoice. */
export function convertToInvoice(data: Data, estimateId: number, today: number, now = Date.now()): { data: Data; id: number } | null {
  const est = data.docs.find(d => d.id === estimateId && d.kind === 'EST');
  if (!est || data.docs.some(d => d.fromEstimateId === est.id)) return null;
  const c = claim(data, 'INV');
  if (!c) return null;
  const id = topId(data) + 1;
  const notes = [est.notes, c.data.business.paymentNotes].filter(s => s.trim()).join('\n\n');
  const at = after(data, now);
  const inv: Doc = {
    ...est,
    id,
    kind: 'INV',
    number: c.number,
    issueDay: today,
    dueDay: today + 14,
    status: 'DRAFT',
    notes,
    fromEstimateId: est.id,
    updatedAt: at,
    currency: billable(est.currency, c.data),
  };
  // Leaving draft keeps a copy of the client, exactly as setStatus does, so later edits to the client do not rewrite it.
  const kept = est.status === 'DRAFT' && est.clientId != null ? snap(data.clients.find(x => x.id === est.clientId)) : {};
  const docs = data.docs.map(d => (d.id === est.id ? { ...d, ...kept, status: 'CONVERTED' as Status, updatedAt: at } : d));
  const copied = copyItems(data.items, est.id, id, id + 1);
  return { id, data: { ...c.data, docs: [...docs, inv], items: [...data.items, ...copied], lastId: id + copied.length } };
}

export function duplicate(data: Data, docId: number, today: number, now = Date.now()): { data: Data; id: number } | null {
  const src = data.docs.find(d => d.id === docId);
  if (!src) return null;
  const c = claim(data, src.kind);
  if (!c) return null;
  const id = topId(data) + 1;
  const copy: Doc = {
    ...src,
    id,
    number: c.number,
    issueDay: today,
    dueDay: src.dueDay == null ? null : dueFrom(today, src.dueDay - src.issueDay),
    status: 'DRAFT',
    fromEstimateId: null,
    updatedAt: after(data, now),
    currency: billable(src.currency, c.data),
    // New work: rounded the way new work is, never the cent rounding a 1.0.1 original keeps.
    centRound: undefined,
  };
  const copied = copyItems(data.items, src.id, id, id + 1);
  return { id, data: { ...c.data, docs: [...data.docs, copy], items: [...data.items, ...copied], lastId: id + copied.length } };
}

export function editDoc(data: Data, docId: number, change: Partial<Omit<Doc, 'id'>>, now = Date.now()): Data {
  const d = data.docs.find(x => x.id === docId);
  // 42s: a change that would leave dates the app could not read back on the next launch is refused, not saved.
  if (d && ('issueDay' in change || 'dueDay' in change) && !readable({ ...d, ...change })) return data;
  const at = after(data, now);
  return { ...data, docs: data.docs.map(x => (x.id === docId ? { ...x, ...change, updatedAt: at } : x)) };
}

function snap(c: Client | undefined): Pick<Doc, 'snapName' | 'snapEmail' | 'snapPhone' | 'snapAddress'> {
  return { snapName: c?.name ?? '', snapEmail: c?.email ?? '', snapPhone: c?.phone ?? '', snapAddress: c?.address ?? '' };
}

/** Choosing a client (or none). The kept copy is replaced too, so a draft left by a deleted client can be cleared. */
export function setClient(data: Data, docId: number, clientId: number | null, now = Date.now()): Data {
  const d = data.docs.find(x => x.id === docId);
  if (!d) return data;
  const c = clientId == null ? undefined : data.clients.find(x => x.id === clientId);
  return editDoc(data, docId, { clientId: c ? c.id : null, ...snap(c) }, now);
}

/** A new issue date. A due date it would pass moves with it, keeping the same number of days to pay. */
export function setIssueDay(data: Data, docId: number, day: number, now = Date.now()): Data {
  const d = data.docs.find(x => x.id === docId);
  if (!d) return data;
  const dueDay = d.dueDay != null && d.dueDay < day ? dueFrom(day, d.dueDay - d.issueDay) : d.dueDay;
  return editDoc(data, docId, { issueDay: day, dueDay }, now);
}

/** A due (or valid-until) date before the document's own date is refused (APP-CHECKLIST rule 40u). */
export function setDueDay(data: Data, docId: number, day: number, now = Date.now()): Data {
  const d = data.docs.find(x => x.id === docId);
  if (!d || day < d.issueDay) return data;
  return editDoc(data, docId, { dueDay: day }, now);
}

/** Leaving draft keeps a copy of the client as they are now, so later edits to the client do not rewrite it. */
export function setStatus(data: Data, docId: number, status: Status, now = Date.now()): Data {
  const d = data.docs.find(x => x.id === docId);
  if (!d || d.status === status) return data;
  const change: Partial<Doc> = { status };
  if (d.status === 'DRAFT' && status !== 'DRAFT' && d.clientId != null) {
    Object.assign(change, snap(data.clients.find(c => c.id === d.clientId)));
  }
  return editDoc(data, docId, change, now);
}

export function deleteDoc(data: Data, docId: number): Data {
  return {
    ...data,
    docs: data.docs
      .filter(d => d.id !== docId)
      .map(d => (d.fromEstimateId === docId ? { ...d, fromEstimateId: null } : d)),
    items: data.items.filter(i => i.docId !== docId),
  };
}

/** What the Delete question says. A sent or paid document is a record of business done, so the question says so. */
export function deleteQuestion(d: Pick<Doc, 'number' | 'status'>): string {
  const sure = 'This removes it from the phone and the spreadsheet. It cannot be undone.';
  if (d.status === 'PAID') return `${d.number} is marked paid. ${sure}`;
  if (d.status === 'SENT') return `${d.number} has been sent. ${sure}`;
  return 'This removes it from the phone. It cannot be undone.';
}

/** Deletes it only if it is still as it was when the person said yes (APP-CHECKLIST rule 41c): a document that was
 *  sent or marked paid while the question was open is left alone, so the question can be asked again. */
export function deleteDocIfStill(data: Data, docId: number, seen: Doc['status']): Data {
  const d = data.docs.find(x => x.id === docId);
  return d && d.status === seen ? deleteDoc(data, docId) : data;
}

/** A new document left before anything was put in it is thrown away. */
export function dropIfEmpty(data: Data, docId: number): Data {
  const d = data.docs.find(x => x.id === docId);
  if (!d || d.clientId != null || d.status !== 'DRAFT') return data;
  if (!data.items.filter(i => i.docId === docId).every(blankLine)) return data;
  // Hand its number back if it was the last one given out, so a document opened and left empty leaves no gap.
  const out = deleteDoc(data, docId);
  const est = d.kind === 'EST';
  const last = est ? out.business.lastEstimateNo : out.business.lastInvoiceNo;
  if (numberPart(d.number, PREFIX[d.kind]) !== last) return out;
  const business = est ? { ...out.business, lastEstimateNo: last - 1 } : { ...out.business, lastInvoiceNo: last - 1 };
  return { ...out, business };
}

// ---- lines ----

export function addItem(data: Data, docId: number, fill?: Partial<Pick<Item, 'description' | 'unitCents' | 'qtyMilli'>>): { data: Data; id: number } {
  const mine = data.items.filter(i => i.docId === docId);
  const position = mine.reduce((m, i) => Math.max(m, i.position + 1), 0);
  const id = topId(data) + 1;
  const item: Item = { id, docId, position, description: '', qtyMilli: 1000, unitCents: 0, ...fill };
  return { id, data: touch({ ...data, items: [...data.items, item], lastId: id }, docId) };
}

export function editItem(data: Data, itemId: number, change: Partial<Pick<Item, 'description' | 'qtyMilli' | 'unitCents'>>): Data {
  const it = data.items.find(i => i.id === itemId);
  if (!it) return data;
  // Typing a price again settles a lost price, and a quantity a lost quantity: never one for the other.
  const next = (i: Item): Item => {
    const out = { ...i, ...change };
    const left = reviewLeft(i.review, change.unitCents !== undefined, change.qtyMilli !== undefined);
    if (left) out.review = left;
    else delete out.review;
    return out;
  };
  return touch({ ...data, items: data.items.map(i => (i.id === itemId ? next(i) : i)) }, it.docId);
}

export function removeItem(data: Data, itemId: number): Data {
  const it = data.items.find(i => i.id === itemId);
  if (!it) return data;
  return touch({ ...data, items: data.items.filter(i => i.id !== itemId) }, it.docId);
}

function touch(data: Data, docId: number, now = Date.now()): Data {
  const at = after(data, now);
  return { ...data, docs: data.docs.map(d => (d.id === docId ? { ...d, updatedAt: at } : d)) };
}

export type Suggestion = { description: string; unitCents: number };

/** Things sold before whose words start with (or contain) what is typed, newest price first, one per wording. */
export function suggestions(data: Data, typed: string, exceptItem?: number, limit = 4, currency?: string): Suggestion[] {
  const q = typed.trim().toLowerCase();
  if (q.length < 2) return [];
  const updated = new Map(data.docs.map(d => [d.id, d.updatedAt]));
  // A price is only offered in the money it was charged in: $100 is never put on a euro invoice as 100.
  const sameMoney = new Set(data.docs.filter(d => currency == null || d.currency === currency).map(d => d.id));
  const rows = data.items
    // A line whose price was lost (waiting to be checked) holds no real price to offer.
    .filter(i => i.id !== exceptItem && i.description.trim() && sameMoney.has(i.docId) && i.review !== true && i.review !== 'price')
    .sort((a, b) => (updated.get(b.docId) ?? 0) - (updated.get(a.docId) ?? 0) || b.id - a.id);
  const seen = new Set<string>();
  const starts: Suggestion[] = [];
  const contains: Suggestion[] = [];
  for (const i of rows) {
    const words = i.description.trim();
    const key = words.toLowerCase();
    if (seen.has(key) || key === q) continue;
    if (key.startsWith(q)) starts.push({ description: words, unitCents: i.unitCents });
    else if (key.includes(q)) contains.push({ description: words, unitCents: i.unitCents });
    else continue;
    seen.add(key);
  }
  return [...starts, ...contains].slice(0, limit);
}

// ---- clients ----

export function newClient(data: Data, fill?: Partial<Omit<Client, 'id'>>): { data: Data; id: number } {
  const id = topId(data) + 1;
  const c: Client = { id, name: '', email: '', phone: '', address: '', ...fill };
  return { id, data: { ...data, clients: [...data.clients, c], lastId: id } };
}

export function editClient(data: Data, clientId: number, change: Partial<Omit<Client, 'id'>>): Data {
  return { ...data, clients: data.clients.map(c => (c.id === clientId ? { ...c, ...change } : c)) };
}

/** Their documents stay, in the lists and the spreadsheet, still showing who they were for: a sent one keeps the copy
 *  made at sending, and a draft gets a copy of the client as they are now (APP-CHECKLIST rule 40r). */
export function deleteClient(data: Data, clientId: number): Data {
  const c = data.clients.find(x => x.id === clientId);
  return {
    ...data,
    clients: data.clients.filter(x => x.id !== clientId),
    docs: data.docs.map(d => (d.clientId !== clientId ? d : d.status === 'DRAFT' ? { ...d, ...snap(c), clientId: null } : { ...d, clientId: null })),
  };
}

export function dropClientIfBlank(data: Data, clientId: number): Data {
  const c = data.clients.find(x => x.id === clientId);
  if (!c || c.name.trim() || c.email.trim() || c.phone.trim() || c.address.trim()) return data;
  return deleteClient(data, clientId);
}

// ---- client names (APP-CHECKLIST rule 40y): trimmed, never blank, one client per name ----

/** The name as it is kept: no spaces at the ends, runs of spaces made one. */
export const tidyName = (s: string) => s.normalize('NFKC').replace(/\s+/g, ' ').trim();
/** Two names are the same client when they match ignoring capitals and spacing. */
export const nameKey = (s: string) => tidyName(s).toLocaleLowerCase();

/** The earlier client with the same name as this one, if there is one. */
export function sameNameAs(data: Data, clientId: number): Client | undefined {
  const c = data.clients.find(x => x.id === clientId);
  const key = c ? nameKey(c.name) : '';
  if (!key) return undefined;
  return data.clients.find(x => x.id !== clientId && nameKey(x.name) === key);
}

/** Run when a client screen closes. The name is tidied; a blank name with other details takes the email, phone or
 *  first address line; a name another client already has joins the two into the other one (its documents move
 *  over, and blank details are filled from this one); a client with nothing at all is dropped. */
export function leaveClient(data: Data, clientId: number): Data {
  const c = data.clients.find(x => x.id === clientId);
  if (!c) return data;
  const name = tidyName(c.name) || tidyName(c.email) || tidyName(c.phone) || tidyName(c.address.split('\n').find(l => l.trim()) ?? '');
  if (!name) return dropClientIfBlank(data, clientId);
  let out = name === c.name ? data : editClient(data, clientId, { name });
  const twin = sameNameAs(out, clientId);
  if (!twin) return out;
  const fill = (a: string, b: string) => (a.trim() ? a : b);
  out = editClient(out, twin.id, { email: fill(twin.email, c.email), phone: fill(twin.phone, c.phone), address: fill(twin.address, c.address) });
  return {
    ...out,
    clients: out.clients.filter(x => x.id !== clientId),
    docs: out.docs.map(d => (d.clientId === clientId ? { ...d, clientId: twin.id } : d)),
  };
}

export function docCountFor(data: Data, clientId: number): number {
  return data.docs.filter(d => d.clientId === clientId).length;
}
