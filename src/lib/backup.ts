// The whole business in one file the person keeps. Same format as Android Plainbill, so a backup made on either
// phone restores on the other. Backups and the spreadsheet are always free.
import { bpFromRate, MAX_CENTS, MAX_MILLI, MAX_RATE, plainCents, rateFromBp, totals } from './money';
import {
  isoDay,
  linesByDoc,
  MAX_DAY,
  MAX_NO,
  MIN_DAY,
  shownClient,
  type Business,
  type Client,
  type Data,
  type Doc,
  type Item,
} from './model';
import { repairData } from './repair';
import { parseSent } from './sends';
import { Est, est, Tax } from './words';

const APP = 'plainbill';
const VERSION = 1;

export const NOT_BACKUP = 'This is not a Plainbill backup file.';
export const NEWER = 'This backup was made by a newer Plainbill. Update the app first.';
export const EMPTY = 'This backup file is empty. Nothing was changed.';
export const CUT_OFF = 'This backup file is cut off (it ends part-way through). Nothing was changed. Make the backup again, or use an older copy.';

/** [logo] is the logo picture as base64, or null. */
export function exportBackup(data: Data, logo: string | null, now = Date.now(), sent: readonly string[] = []): string {
  const b = data.business;
  return JSON.stringify({
    app: APP,
    version: VERSION,
    madeAt: now,
    // Invoices already counted on the free plan ("2026-11:INV-0004"): resending them stays free after a restore.
    sent,
    business: {
      name: b.name,
      address: b.address,
      email: b.email,
      phone: b.phone,
      taxId: b.taxId,
      currency: b.currency,
      // Both forms, as Plainbill Android 1.1 writes them: the three-decimal rate, and the two-decimal one older apps read.
      defaultTaxBp: bpFromRate(b.defaultTaxRate),
      defaultTaxRate: b.defaultTaxRate,
      paymentNotes: b.paymentNotes,
      lastInvoiceNo: b.lastInvoiceNo,
      lastEstimateNo: b.lastEstimateNo,
      logo,
    },
    clients: data.clients.map(c => ({ id: c.id, name: c.name, email: c.email, phone: c.phone, address: c.address })),
    docs: data.docs.map(d => ({
      id: d.id,
      kind: d.kind,
      number: d.number,
      clientId: d.clientId,
      issueDay: d.issueDay,
      dueDay: d.dueDay,
      status: d.status,
      taxBp: bpFromRate(d.taxRate),
      discountBp: bpFromRate(d.discountRate),
      taxRate: d.taxRate,
      discountRate: d.discountRate,
      notes: d.notes,
      fromEstimateId: d.fromEstimateId,
      updatedAt: d.updatedAt,
      currency: d.currency,
      snapName: d.snapName,
      snapEmail: d.snapEmail,
      snapPhone: d.snapPhone,
      snapAddress: d.snapAddress,
    })),
    items: data.items.map(i => ({
      id: i.id,
      docId: i.docId,
      position: i.position,
      description: i.description,
      qtyMilli: i.qtyMilli,
      unitCents: i.unitCents,
    })),
  });
}

export type Contents = { data: Data; logo: string | null; summary: string; sent: string[] };

class Damaged extends Error {}

function damaged(why: string): never {
  throw new Damaged(`This backup file is damaged (${why}).`);
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function str(o: Obj, k: string): string {
  const v = o[k];
  if (typeof v !== 'string') damaged('a field is missing');
  return v;
}

function int(o: Obj, k: string): number {
  const v = o[k];
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) damaged('a number is missing');
  return v;
}

/** The three-decimal rate when the backup has one (iPhone 1.0.2, Android 1.1), else the two-decimal one; -1 if out of range. */
function rateOf(o: Obj, name: string): number {
  return o[name + 'Rate'] !== undefined ? int(o, name + 'Rate') : rateFromBp(int(o, name + 'Bp'));
}

function intOrNull(o: Obj, k: string): number | null {
  return o[k] === null || o[k] === undefined ? null : int(o, k);
}

function arr(o: Obj, k: string): Obj[] {
  const v = o[k];
  if (!Array.isArray(v) || !v.every(isObj)) damaged('a list is missing');
  return v as Obj[];
}

const B64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** True for base64 that starts like a PNG, JPEG, GIF, WebP or HEIC picture. */
export function looksLikePicture(b64: string): boolean {
  if (b64.length < 16 || b64.length % 4 !== 0 || !B64.test(b64)) return false;
  let head: string;
  try {
    head = atob(b64.slice(0, 24));
  } catch {
    return false;
  }
  const bytes = Array.from(head, ch => ch.charCodeAt(0));
  const at = (s: string, off = 0) => s.split('').every((ch, i) => bytes[off + i] === ch.charCodeAt(0));
  return (
    (bytes[0] === 0x89 && at('PNG', 1)) ||
    (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
    at('GIF8') ||
    (at('RIFF') && at('WEBP', 8)) ||
    at('ftyp', 4)
  );
}

/** Reads a backup completely, so a damaged or foreign file is refused before anything on the phone is touched.
 *  Throws an Error whose message can be shown as it is. */
export function readBackup(text: string): Contents {
  if (!text.trim()) throw new Error(EMPTY);
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    // The start of a real backup that does not read to the end was cut off in copying, not some other file.
    if (/^\s*\{/.test(text) && /"app"\s*:\s*"plainbill"/.test(text.slice(0, 400))) throw new Error(CUT_OFF);
    throw new Error(NOT_BACKUP);
  }
  if (!isObj(o) || o.app !== APP) throw new Error(NOT_BACKUP);
  if (typeof o.version !== 'number' || o.version < 1) throw new Error(NOT_BACKUP);
  if (o.version > VERSION) throw new Error(NEWER);
  try {
    return parse(o);
  } catch (e) {
    if (e instanceof Damaged) throw new Error(e.message);
    throw new Error('This backup file is damaged.');
  }
}

function parse(o: Obj): Contents {
  if (!isObj(o.business)) damaged('the business details are missing');
  const bj = o.business;
  const logo = bj.logo === null || bj.logo === undefined ? null : str(bj, 'logo');
  if (logo != null && !looksLikePicture(logo)) damaged('the logo is not a picture');
  const business: Business = {
    name: str(bj, 'name'),
    address: str(bj, 'address'),
    email: str(bj, 'email'),
    phone: str(bj, 'phone'),
    // Backups made before the tax ID field have none: that is not damage.
    taxId: bj.taxId === undefined ? '' : str(bj, 'taxId'),
    currency: str(bj, 'currency'),
    defaultTaxRate: rateOf(bj, 'defaultTax'),
    paymentNotes: str(bj, 'paymentNotes'),
    lastInvoiceNo: int(bj, 'lastInvoiceNo'),
    lastEstimateNo: int(bj, 'lastEstimateNo'),
    logo: null,
  };
  const clients: Client[] = arr(o, 'clients').map(c => ({
    id: int(c, 'id'),
    name: str(c, 'name'),
    email: str(c, 'email'),
    phone: str(c, 'phone'),
    address: str(c, 'address'),
  }));
  const docs: Doc[] = arr(o, 'docs').map(d => {
    const kind = str(d, 'kind');
    const status = str(d, 'status');
    if (kind !== 'INV' && kind !== 'EST') damaged('unknown document type or status');
    if (status !== 'DRAFT' && status !== 'SENT' && status !== 'PAID' && status !== 'CONVERTED') damaged('unknown document type or status');
    return {
      id: int(d, 'id'),
      kind,
      number: str(d, 'number'),
      clientId: intOrNull(d, 'clientId'),
      issueDay: int(d, 'issueDay'),
      dueDay: intOrNull(d, 'dueDay'),
      status,
      taxRate: rateOf(d, 'tax'),
      discountRate: rateOf(d, 'discount'),
      notes: str(d, 'notes'),
      fromEstimateId: intOrNull(d, 'fromEstimateId'),
      updatedAt: int(d, 'updatedAt'),
      currency: str(d, 'currency'),
      snapName: str(d, 'snapName'),
      snapEmail: str(d, 'snapEmail'),
      snapPhone: str(d, 'snapPhone'),
      snapAddress: str(d, 'snapAddress'),
    };
  });
  const items: Item[] = arr(o, 'items').map(i => ({
    id: int(i, 'id'),
    docId: int(i, 'docId'),
    position: int(i, 'position'),
    description: str(i, 'description'),
    qtyMilli: int(i, 'qtyMilli'),
    unitCents: int(i, 'unitCents'),
  }));

  const docIds = new Set(docs.map(d => d.id));
  const clientIds = new Set(clients.map(c => c.id));
  if (!items.every(i => docIds.has(i.docId)) || !docs.every(d => d.clientId == null || clientIds.has(d.clientId))) {
    damaged('some lines point at missing documents');
  }
  const inDays = (n: number) => n >= MIN_DAY && n <= MAX_DAY;
  const inRate = (n: number) => n >= 0 && n <= MAX_RATE;
  const ok =
    docIds.size === docs.length &&
    clientIds.size === clients.length &&
    new Set(items.map(i => i.id)).size === items.length &&
    [...docs, ...clients, ...items].every(r => r.id > 0) &&
    // rule 41k: the same date rule as the editor, which never lets a due date fall before the issue date
    docs.every(d => inDays(d.issueDay) && (d.dueDay == null || (inDays(d.dueDay) && d.dueDay >= d.issueDay)) && inRate(d.taxRate) && inRate(d.discountRate)) &&
    items.every(i => i.qtyMilli >= 0 && i.qtyMilli <= MAX_MILLI && Math.abs(i.unitCents) <= MAX_CENTS) &&
    inRate(business.defaultTaxRate) &&
    business.lastInvoiceNo >= 0 &&
    business.lastInvoiceNo <= MAX_NO &&
    business.lastEstimateNo >= 0 &&
    business.lastEstimateNo <= MAX_NO;
  if (!ok) damaged('some values are out of range');
  // Rule 41y: the same limits as the phone's own file loader. Anything it would repair or leave out on the next
  // launch (a currency that is not a three-letter code, a blank document number, a negative time) is refused here,
  // before anything is replaced, instead of being restored and then quietly changed or lost.
  if (repairData({ business, clients, docs, items }, business.currency, MIN_DAY)?.fixed === -1) damaged('some values are out of range');

  const inv = docs.filter(d => d.kind === 'INV').length;
  const summary = `${inv} invoices, ${docs.length - inv} ${est}s, ${clients.length} clients`;
  // Older and Android backups have no list: nothing is counted from them. A list that is there must read whole.
  if (o.sent !== undefined && !Array.isArray(o.sent)) damaged('the counted invoices are unreadable');
  const sent = Array.isArray(o.sent) ? parseSent(JSON.stringify(o.sent)) : [];
  if (Array.isArray(o.sent) && sent.length !== o.sent.length) damaged('the counted invoices are unreadable');
  return { data: { business, clients, docs, items }, logo, summary, sent };
}

/** Replaces everything with the backup. Numbers this phone already handed out are never issued again. */
export function restored(current: Data, c: Contents, logoName: string | null): Data {
  // Ids keep counting past everything this phone has handed out, so a send still finishing from before the restore
  // can never match a restored record by id.
  let lastId = current.lastId ?? 0;
  for (const d of [current, c.data]) for (const rows of [d.docs, d.items, d.clients]) for (const r of rows) lastId = Math.max(lastId, r.id);
  return {
    ...c.data,
    lastId,
    business: {
      ...c.data.business,
      logo: logoName,
      lastInvoiceNo: Math.max(c.data.business.lastInvoiceNo, current.business.lastInvoiceNo),
      lastEstimateNo: Math.max(c.data.business.lastEstimateNo, current.business.lastEstimateNo),
    },
  };
}

// ---- spreadsheet ----

/** Quotes a cell, and stops a client name such as "=SUM(...)" being run as a formula. */
export function cell(v: string): string {
  const number = /^-?\d+(\.\d+)?$/.test(v); // amounts stay numbers, so a credit of -20.00 still adds up
  const safe = !number && v.length > 0 && '=+-@\t\r'.includes(v[0]) ? `'${v}` : v;
  return /[,"\r\n]/.test(safe) || safe !== v ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** One row per invoice or estimate, for an accountant or a spreadsheet. */
export function csv(data: Data): string {
  // Lines grouped once: looking each document's lines up in the whole list took seconds at a few thousand documents.
  const byDoc = linesByDoc(data.items);
  const rows = [...data.docs]
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.issueDay - b.issueDay || a.id - b.id)
    .map(d => {
      const t = totals(byDoc.get(d.id) ?? [], d.discountRate, d.taxRate, d.currency);
      return [
        d.kind === 'EST' ? Est : 'Invoice',
        d.number,
        d.status.toLowerCase(),
        shownClient(d, data.clients)?.name ?? '',
        isoDay(d.issueDay),
        d.dueDay == null ? '' : isoDay(d.dueDay),
        d.currency,
        plainCents(t.subtotal),
        plainCents(t.discount),
        plainCents(t.tax),
        plainCents(t.total),
      ];
    });
  const head = ['Type', 'Number', 'Status', 'Client', 'Issued', 'Due', 'Currency', 'Subtotal', 'Discount', Tax, 'Total'];
  return [head, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
