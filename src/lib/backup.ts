// The whole business in one file the person keeps. Same format as Android Plainbill, so a backup made on either
// phone restores on the other. Backups and the spreadsheet are always free.
import { bpFromRate, canBillIn, FULL_RATE, MAX_CENTS, MAX_MILLI, MAX_RATE, plainCents, rateFromBp, stepOf, totals } from './money';
import {
  isoDay,
  linesByDoc,
  MAX_DAY,
  MAX_NO,
  MIN_DAY,
  roundingOf,
  shownClient,
  type Business,
  type Client,
  type Data,
  type Doc,
  type Item,
  type Review,
} from './model';
import { repairData } from './repair';
import { parseSent } from './sends';
import { Est, est, Tax } from './words';
import { AppError } from './error-words';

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
      ...(d.centRound ? { centRound: true } : {}),
    })),
    items: data.items.map(i => ({
      id: i.id,
      docId: i.docId,
      position: i.position,
      description: i.description,
      qtyMilli: i.qtyMilli,
      unitCents: i.unitCents,
      // A line still waiting to be checked stays blocked after a restore (Android ignores the field).
      // "review" stays true for readers that know only that (older iPhone versions, Android); the part is extra.
      ...(i.review ? { review: true, ...(i.review === true ? {} : { reviewPart: i.review }) } : {}),
    })),
  });
}

/** [note]: what the restore will change on the way in, said before and after it (null for nothing). */
export type Contents = { data: Data; logo: string | null; summary: string; sent: string[]; note: string | null };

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

function reviewOf(v: unknown): Review {
  if (v === true || v === 'price' || v === 'qty') return v;
  damaged('a line check mark is unreadable');
}

const B64 = /^[A-Za-z0-9+/]*={0,2}$/;

type Bytes = Uint8Array;
const u32 = (b: Bytes, i: number) => b[i] * 0x1000000 + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]);
const u32le = (b: Bytes, i: number) => b[i + 3] * 0x1000000 + ((b[i + 2] << 16) | (b[i + 1] << 8) | b[i]);
const tag = (b: Bytes, i: number, s: string) => s.split('').every((ch, k) => b[i + k] === ch.charCodeAt(0));
const MAX_SIDE = 20000;

/** PNG: the 8-byte signature, an IHDR of 13 bytes with a sane size first, then chunks that each fit, at least one
 *  IDAT, up to an empty IEND. */
function wholePng(b: Bytes): boolean {
  if (![0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x)) return false;
  if (b.length < 33 || u32(b, 8) !== 13 || !tag(b, 12, 'IHDR')) return false;
  const w = u32(b, 16);
  const h = u32(b, 20);
  if (w < 1 || h < 1 || w > MAX_SIDE || h > MAX_SIDE) return false;
  let i = 8;
  let data = 0;
  while (i + 12 <= b.length) {
    const len = u32(b, i);
    if (i + 12 + len > b.length) return false;
    if (tag(b, i + 4, 'IDAT')) data += len;
    // More than 8 bytes of image data: 8 is the whole zlib stream of nothing (no pixels at all).
    if (tag(b, i + 4, 'IEND')) return len === 0 && data > 8;
    i += 12 + len;
  }
  return false;
}

/** JPEG: SOI, marker segments that each fit, a frame header with a size, the start of scan, and EOI at the end. */
function wholeJpeg(b: Bytes): boolean {
  if (b[0] !== 0xff || b[1] !== 0xd8) return false;
  let end = b.length;
  while (end > 0 && b[end - 1] === 0) end--; // some cameras pad the file with zeros
  if (end < 4 || b[end - 2] !== 0xff || b[end - 1] !== 0xd9) return false;
  let i = 2;
  let frame = false;
  while (i + 4 <= end) {
    if (b[i] !== 0xff) return false;
    const m = b[i + 1];
    if (m === 0xff) {
      i++; // fill byte
      continue;
    }
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2 || i + 2 + len > end) return false;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (len < 8 || !((b[i + 5] << 8) | b[i + 6]) || !((b[i + 7] << 8) | b[i + 8])) return false;
      frame = true;
    }
    if (m === 0xda) return frame;
    i += 2 + len;
  }
  return false;
}

/** GIF: the header with a size, ending in the trailer byte. */
function wholeGif(b: Bytes): boolean {
  if (!tag(b, 0, 'GIF87a') && !tag(b, 0, 'GIF89a')) return false;
  if (b.length < 14 || !(b[6] | (b[7] << 8)) || !(b[8] | (b[9] << 8))) return false;
  return b[b.length - 1] === 0x3b;
}

/** WebP: a RIFF file whose stated length is the file's length, holding a VP8 chunk. */
function wholeWebp(b: Bytes): boolean {
  if (!tag(b, 0, 'RIFF') || !tag(b, 8, 'WEBP') || !tag(b, 12, 'VP8')) return false;
  const size = u32le(b, 4) + 8;
  return size === b.length || size + 1 === b.length; // a padding byte is allowed
}

/** HEIC: top-level boxes that start with ftyp, fit end to end exactly, and include meta and mdat. */
function wholeHeic(b: Bytes): boolean {
  if (!tag(b, 4, 'ftyp')) return false;
  let i = 0;
  let meta = false;
  let mdat = false;
  while (i < b.length) {
    if (i + 8 > b.length) return false;
    let size = u32(b, i);
    if (size === 1) {
      if (i + 16 > b.length) return false;
      size = u32(b, i + 8) * 0x100000000 + u32(b, i + 12);
    } else if (size === 0) size = b.length - i;
    if (size < 8 || i + size > b.length) return false;
    if (tag(b, i + 4, 'meta')) meta = true;
    if (tag(b, i + 4, 'mdat')) mdat = true;
    i += size;
  }
  return meta && mdat;
}

/** True for base64 that is a whole PNG, JPEG, GIF, WebP or HEIC picture: not just the right first bytes but the
 *  file's structure from start to end, so a cut-off or made-up logo refuses the whole backup (rule 43n). */
export function looksLikePicture(b64: string): boolean {
  if (b64.length < 16 || b64.length % 4 !== 0 || !B64.test(b64)) return false;
  let raw: string;
  try {
    raw = atob(b64);
  } catch {
    return false;
  }
  const b = Uint8Array.from(raw, ch => ch.charCodeAt(0));
  if (b[0] === 0x89) return wholePng(b);
  if (b[0] === 0xff) return wholeJpeg(b);
  if (tag(b, 0, 'GIF8')) return wholeGif(b);
  if (tag(b, 0, 'RIFF')) return wholeWebp(b);
  if (tag(b, 4, 'ftyp')) return wholeHeic(b);
  return false;
}

/** Reads a backup completely, so a damaged or foreign file is refused before anything on the phone is touched.
 *  Throws an Error whose message can be shown as it is. */
/** [currency]: the phone's own, used for new work when the backup's default is one Plainbill cannot bill in. */
export function readBackup(text: string, currency = 'USD'): Contents {
  if (!text.trim()) throw new AppError(EMPTY);
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    // The start of a real backup that does not read to the end was cut off in copying, not some other file.
    if (/^\s*\{/.test(text) && /"app"\s*:\s*"plainbill"/.test(text.slice(0, 400))) throw new AppError(CUT_OFF);
    throw new AppError(NOT_BACKUP);
  }
  if (!isObj(o) || o.app !== APP) throw new AppError(NOT_BACKUP);
  if (typeof o.version !== 'number' || o.version < 1) throw new AppError(NOT_BACKUP);
  if (o.version > VERSION) throw new AppError(NEWER);
  try {
    return parse(o, currency);
  } catch (e) {
    if (e instanceof Damaged) throw new AppError(e.message); // raw-ok: Damaged holds our own sentence
    throw new AppError('This backup file is damaged.');
  }
}

function parse(o: Obj, phoneCurrency: string): Contents {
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
      // Saved by 1.0.1 (basis points only) or marked so, in a currency without cents: amounts stay rounded to the cent,
      // as issued (see Doc.centRound). Currencies with cents round the same either way and are left unmarked.
      ...((d.centRound === true || (d.taxRate === undefined && d.taxBp !== undefined)) &&
      stepOf(String(d.currency)) > 1n
        ? { centRound: true as const }
        : {}),
    };
  });
  const items: Item[] = arr(o, 'items').map(i => ({
    id: int(i, 'id'),
    docId: int(i, 'docId'),
    position: int(i, 'position'),
    description: str(i, 'description'),
    qtyMilli: int(i, 'qtyMilli'),
    unitCents: int(i, 'unitCents'),
    ...(i.review === undefined ? {} : { review: i.reviewPart === undefined ? reviewOf(i.review) : (reviewOf(i.review), reviewOf(i.reviewPart)) }),
  }));

  const docIds = new Set(docs.map(d => d.id));
  const clientIds = new Set(clients.map(c => c.id));
  if (!items.every(i => docIds.has(i.docId)) || !docs.every(d => d.clientId == null || clientIds.has(d.clientId))) {
    damaged('some lines point at missing documents');
  }
  const inDays = (n: number) => n >= MIN_DAY && n <= MAX_DAY;
  const inRate = (n: number) => n >= 0 && n <= MAX_RATE;
  // The editor never takes more than 100% off: more would turn an amount owed into a credit.
  const inDiscount = (n: number) => n >= 0 && n <= FULL_RATE;
  const ok =
    docIds.size === docs.length &&
    clientIds.size === clients.length &&
    new Set(items.map(i => i.id)).size === items.length &&
    [...docs, ...clients, ...items].every(r => r.id > 0) &&
    // rule 41k: the same date rule as the editor, which never lets a due date fall before the issue date
    docs.every(d => inDays(d.issueDay) && (d.dueDay == null || (inDays(d.dueDay) && d.dueDay >= d.issueDay)) && inRate(d.taxRate) && inDiscount(d.discountRate)) &&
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
  // A default currency Plainbill cannot bill in exactly (KWD has three decimals) or does not know is not damage, since
  // old documents may keep theirs, but new work must not start in it: the phone's own currency takes its place, and
  // the person is told before and after the restore.
  let note: string | null = null;
  if (/^[A-Z]{3}$/.test(business.currency) && !canBillIn(business.currency)) {
    note = `The backup's default currency ${business.currency} is one Plainbill cannot bill in exactly, so new documents will use ${phoneCurrency}. Change it in My business.`;
    business.currency = phoneCurrency;
  }
  if (repairData({ business, clients, docs, items }, business.currency, MIN_DAY)?.fixed !== 0) damaged('some values are out of range');

  const inv = docs.filter(d => d.kind === 'INV').length;
  const summary = `${inv} invoices, ${docs.length - inv} ${est}s, ${clients.length} clients`;
  // Older and Android backups have no list: nothing is counted from them. A list that is there must read whole.
  if (o.sent !== undefined && !Array.isArray(o.sent)) damaged('the counted invoices are unreadable');
  const sent = Array.isArray(o.sent) ? parseSent(JSON.stringify(o.sent)) : [];
  if (Array.isArray(o.sent) && sent.length !== o.sent.length) damaged('the counted invoices are unreadable');
  return { data: { business, clients, docs, items }, logo, summary, sent, note };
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
      const t = totals(byDoc.get(d.id) ?? [], d.discountRate, d.taxRate, roundingOf(d));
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
