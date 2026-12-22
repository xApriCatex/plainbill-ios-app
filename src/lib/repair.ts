// Reading the phone's own data file record by record (APP-CHECKLIST rule 41). One damaged invoice, line or client
// is repaired with safe values or, when it cannot be, left out; everything else opens as normal and the home screen
// says how many were touched. The untouched original is kept beside the data file first (see store.init).
// The app always writes every field, so a field that is missing is damage too: it is filled with a safe value AND
// counted, never filled quietly. A line that lost its price or quantity is marked for review instead of reading 0.
import { canBillIn, FULL_RATE, MAX_CENTS, MAX_MILLI, MAX_RATE, rateFromBp, stepOf } from './money';
import { emptyBusiness, MAX_DAY, MAX_NO, MIN_DAY, type Business, type Client, type Data, type Doc, type Item, type Review } from './model';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const STATUSES = ['DRAFT', 'SENT', 'PAID', 'CONVERTED'] as const;

export type Repaired = { data: Data; fixed: number; marked?: number };

/** Null when the file is not Plainbill data at all (then saving stays locked, as before). */
export function repairData(raw: unknown, currency: string, today: number): Repaired | null {
  if (!isObj(raw) || !isObj(raw.business) || !Array.isArray(raw.docs)) return null;
  let fixed = 0;
  // Each record counts once however many of its fields needed fixing.
  let touched = false;
  const mark = () => (touched = true);
  const text = (o: Obj, k: string, d = ''): string => {
    if (typeof o[k] === 'string') return o[k] as string;
    mark();
    return d;
  };
  const whole = (o: Obj, k: string, d: number, ok: (n: number) => boolean): number => {
    const v = o[k];
    if (isInt(v) && ok(v)) return v;
    mark();
    return d;
  };
  const wholeOrNull = (o: Obj, k: string, ok: (n: number) => boolean): number | null => {
    const v = o[k];
    if (v === null) return null;
    if (isInt(v) && ok(v)) return v;
    mark();
    return null;
  };
  const done = () => {
    if (touched) fixed++;
    touched = false;
  };
  const inDay = (n: number) => n >= MIN_DAY && n <= MAX_DAY;
  const inRate = (n: number) => n >= 0 && n <= MAX_RATE;
  // 1.0.1 saved two-decimal basis points (taxBp): read as the same rate, not counted as a repair.
  // [max]: the editor's own ceiling (a discount never passes 100%, so an amount owed never turns into a credit).
  const rate = (o: Obj, name: string, max = MAX_RATE): number =>
    o[name + 'Rate'] === undefined && o[name + 'Bp'] !== undefined
      ? whole(o, name + 'Bp', 0, n => rateFromBp(n) >= 0 && rateFromBp(n) <= max) * 10
      : whole(o, name + 'Rate', 0, n => inRate(n) && n <= max);
  // A discount past 100% was always billed as 100% (the totals cap it): kept at that, never dropped to none, which
  // would send the client a full-price invoice.
  const discount = (o: Obj): number => {
    const v = rate(o, 'discount');
    if (v <= FULL_RATE) return v;
    mark();
    return FULL_RATE;
  };
  const inNo = (n: number) => n >= 0 && n <= MAX_NO;
  const code = (v: string) => /^[A-Z]{3}$/.test(v);

  const bj = raw.business;
  const base = emptyBusiness(currency);
  const bCurrency = text(bj, 'currency', base.currency);
  const business: Business = {
    name: text(bj, 'name'),
    address: text(bj, 'address'),
    email: text(bj, 'email'),
    phone: text(bj, 'phone'),
    // Saved before the tax ID field existed: empty, and not counted as a repair.
    taxId: bj.taxId === undefined ? '' : text(bj, 'taxId'),
    // New work starts in this currency, so it must be one the editor can bill in exactly (not KWD's three decimals).
    currency: canBillIn(bCurrency) ? bCurrency : (mark(), base.currency),
    defaultTaxRate: rate(bj, 'defaultTax'),
    paymentNotes: text(bj, 'paymentNotes'),
    lastInvoiceNo: whole(bj, 'lastInvoiceNo', 0, inNo),
    lastEstimateNo: whole(bj, 'lastEstimateNo', 0, inNo),
    logo: typeof bj.logo === 'string' ? bj.logo : null,
  };
  if (bj.logo !== null && typeof bj.logo !== 'string') mark();
  done();

  const ids = new Set<number>();
  const firstUse = (v: unknown): v is number => isInt(v) && v > 0 && !ids.has(v) && (ids.add(v), true);

  const clients: Client[] = [];
  for (const c of Array.isArray(raw.clients) ? raw.clients : []) {
    if (!isObj(c) || !firstUse(c.id)) {
      fixed++;
      continue;
    }
    clients.push({ id: c.id, name: text(c, 'name'), email: text(c, 'email'), phone: text(c, 'phone'), address: text(c, 'address') });
    done();
  }
  const clientIds = new Set(clients.map(c => c.id));

  ids.clear();
  const docs: Doc[] = [];
  for (const d of raw.docs) {
    // Without its kind or number a record cannot be shown as any document, so it is left out (and counted).
    if (!isObj(d) || !firstUse(d.id) || (d.kind !== 'INV' && d.kind !== 'EST') || typeof d.number !== 'string' || !d.number.trim()) {
      fixed++;
      continue;
    }
    const status = STATUSES.includes(d.status as Doc['status']) ? (d.status as Doc['status']) : (mark(), 'DRAFT');
    const issueDay = whole(d, 'issueDay', today, inDay);
    let dueDay = wholeOrNull(d, 'dueDay', inDay);
    if (dueDay != null && dueDay < issueDay) {
      mark();
      dueDay = issueDay;
    }
    let clientId = wholeOrNull(d, 'clientId', n => n > 0);
    if (clientId != null && !clientIds.has(clientId)) {
      mark();
      clientId = null;
    }
    const cur = text(d, 'currency', business.currency);
    // Saved by 1.0.1 (rates in basis points only) or already marked: amounts stay rounded to the cent, as issued.
    // Only currencies without cents round differently, so only they are marked.
    const fromOld = d.centRound === true || (d.taxRate === undefined && d.taxBp !== undefined);
    const centRound = fromOld && code(cur) && stepOf(cur) > 1n;
    docs.push({
      id: d.id,
      kind: d.kind,
      number: d.number,
      clientId,
      issueDay,
      dueDay,
      status,
      taxRate: rate(d, 'tax'),
      discountRate: discount(d),
      notes: text(d, 'notes'),
      fromEstimateId: wholeOrNull(d, 'fromEstimateId', n => n > 0),
      updatedAt: whole(d, 'updatedAt', 0, n => n >= 0),
      currency: code(cur) ? cur : (mark(), business.currency),
      snapName: text(d, 'snapName'),
      snapEmail: text(d, 'snapEmail'),
      snapPhone: text(d, 'snapPhone'),
      snapAddress: text(d, 'snapAddress'),
      ...(centRound ? { centRound: true as const } : {}),
    });
    done();
  }
  const docIds = new Set(docs.map(d => d.id));

  ids.clear();
  const items: Item[] = [];
  let pos = 0;
  let marked = 0;
  for (const i of Array.isArray(raw.items) ? raw.items : []) {
    pos++;
    if (!isObj(i) || !firstUse(i.id) || !isInt(i.docId) || !docIds.has(i.docId)) {
      fixed++;
      continue;
    }
    const priceOk = isInt(i.unitCents) && Math.abs(i.unitCents) <= MAX_CENTS;
    const qtyOk = isInt(i.qtyMilli) && i.qtyMilli >= 0 && i.qtyMilli <= MAX_MILLI;
    items.push({
      id: i.id,
      docId: i.docId,
      position: whole(i, 'position', pos, () => true),
      description: text(i, 'description'),
      qtyMilli: whole(i, 'qtyMilli', 1000, n => n >= 0 && n <= MAX_MILLI),
      unitCents: whole(i, 'unitCents', 0, n => Math.abs(n) <= MAX_CENTS),
      // A lost amount is never shown as a real 0: the line asks to be checked, and the invoice cannot go out until it is.
      ...reviewOf(!priceOk, !qtyOk, i.review, mark),
    });
    if (touched && items[items.length - 1].review) marked++;
    done();
  }
  // Without the lists the documents would open empty or clientless: that is damage, not a fresh start.
  if (!Array.isArray(raw.clients)) fixed++;
  if (!Array.isArray(raw.items)) fixed++;
  // Ids keep counting from the highest ever used, so a deleted record's id is never handed out again.
  let lastId = 0;
  if (raw.lastId !== undefined) {
    if (isInt(raw.lastId) && raw.lastId >= 0) lastId = raw.lastId;
    else fixed++;
  }
  for (const r of [...clients, ...docs, ...items]) lastId = Math.max(lastId, r.id);
  return { data: { business, clients, docs, items, lastId }, fixed, ...(marked ? { marked } : {}) };
}

/** A lost price or quantity, or one still waiting to be checked, stays marked by which number it is. */
function reviewOf(lostPrice: boolean, lostQty: boolean, was: unknown, mark: () => void): { review?: Review } {
  // A mark that is there but unreadable is damage: both numbers are asked for again.
  const odd = was !== undefined && was !== true && was !== 'price' && was !== 'qty';
  if (odd) mark();
  const p = lostPrice || odd || was === true || was === 'price';
  const q = lostQty || odd || was === true || was === 'qty';
  return p && q ? { review: true } : p ? { review: 'price' } : q ? { review: 'qty' } : {};
}

export const DAMAGED_COPY = 'plainbill.damaged.json';

/** Shown when the main data file was damaged and the copy saved just before it opened instead. */
export const OLDER_COPY_NOTE =
  "Plainbill's saved file was damaged, so it opened the copy saved just before it. Your most recent change may be missing: check your documents. The damaged file is kept on the phone.";

export function repairNote(n: number): string {
  return `${n} damaged record${n === 1 ? ' was' : 's were'} repaired or left out when Plainbill opened; everything else is as you left it. Check your documents. The file as it was is kept on the phone, so nothing is lost for good.`;
}
