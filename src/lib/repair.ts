// Reading the phone's own data file record by record (APP-CHECKLIST rule 41). One damaged invoice, line or client
// is repaired with safe values or, when it cannot be, left out; everything else opens as normal and the home screen
// says how many were touched. The untouched original is kept beside the data file first (see store.init).
import { MAX_BP, MAX_CENTS, MAX_MILLI } from './money';
import { emptyBusiness, MAX_DAY, MAX_NO, MIN_DAY, type Business, type Client, type Data, type Doc, type Item } from './model';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const STATUSES = ['DRAFT', 'SENT', 'PAID', 'CONVERTED'] as const;

export type Repaired = { data: Data; fixed: number };

/** Null when the file is not Plainbill data at all (then saving stays locked, as before). */
export function repairData(raw: unknown, currency: string, today: number): Repaired | null {
  if (!isObj(raw) || !isObj(raw.business) || !Array.isArray(raw.docs)) return null;
  let fixed = 0;
  // Each record counts once however many of its fields needed fixing.
  let touched = false;
  const mark = () => (touched = true);
  const text = (o: Obj, k: string, d = ''): string => {
    if (typeof o[k] === 'string') return o[k] as string;
    if (o[k] !== undefined) mark();
    return d;
  };
  const whole = (o: Obj, k: string, d: number, ok: (n: number) => boolean): number => {
    const v = o[k];
    if (isInt(v) && ok(v)) return v;
    if (v !== undefined) mark();
    return d;
  };
  const wholeOrNull = (o: Obj, k: string, ok: (n: number) => boolean): number | null => {
    const v = o[k];
    if (v === null || v === undefined) return null;
    if (isInt(v) && ok(v)) return v;
    mark();
    return null;
  };
  const done = () => {
    if (touched) fixed++;
    touched = false;
  };
  const inDay = (n: number) => n >= MIN_DAY && n <= MAX_DAY;
  const inBp = (n: number) => n >= 0 && n <= MAX_BP;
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
    currency: code(bCurrency) ? bCurrency : (mark(), base.currency),
    defaultTaxBp: whole(bj, 'defaultTaxBp', 0, inBp),
    paymentNotes: text(bj, 'paymentNotes'),
    lastInvoiceNo: whole(bj, 'lastInvoiceNo', 0, inNo),
    lastEstimateNo: whole(bj, 'lastEstimateNo', 0, inNo),
    logo: typeof bj.logo === 'string' ? bj.logo : null,
  };
  if (bj.logo != null && typeof bj.logo !== 'string') mark();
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
    if (d.issueDay === undefined) mark();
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
    docs.push({
      id: d.id,
      kind: d.kind,
      number: d.number,
      clientId,
      issueDay,
      dueDay,
      status,
      taxBp: whole(d, 'taxBp', 0, inBp),
      discountBp: whole(d, 'discountBp', 0, inBp),
      notes: text(d, 'notes'),
      fromEstimateId: wholeOrNull(d, 'fromEstimateId', n => n > 0),
      updatedAt: whole(d, 'updatedAt', 0, n => n >= 0),
      currency: code(cur) ? cur : (mark(), business.currency),
      snapName: text(d, 'snapName'),
      snapEmail: text(d, 'snapEmail'),
      snapPhone: text(d, 'snapPhone'),
      snapAddress: text(d, 'snapAddress'),
    });
    done();
  }
  const docIds = new Set(docs.map(d => d.id));

  ids.clear();
  const items: Item[] = [];
  let pos = 0;
  for (const i of Array.isArray(raw.items) ? raw.items : []) {
    pos++;
    if (!isObj(i) || !firstUse(i.id) || !isInt(i.docId) || !docIds.has(i.docId)) {
      fixed++;
      continue;
    }
    items.push({
      id: i.id,
      docId: i.docId,
      position: whole(i, 'position', pos, () => true),
      description: text(i, 'description'),
      qtyMilli: whole(i, 'qtyMilli', 1000, n => n >= 0 && n <= MAX_MILLI),
      unitCents: whole(i, 'unitCents', 0, n => Math.abs(n) <= MAX_CENTS),
    });
    done();
  }
  if (raw.clients !== undefined && !Array.isArray(raw.clients)) fixed++;
  if (raw.items !== undefined && !Array.isArray(raw.items)) fixed++;
  return { data: { business, clients, docs, items }, fixed };
}

export const DAMAGED_COPY = 'plainbill.damaged.json';

export function repairNote(n: number): string {
  return `${n} damaged record${n === 1 ? ' was' : 's were'} repaired or left out when Plainbill opened; everything else is as you left it. Check your documents. The file as it was is kept on the phone, so nothing is lost for good.`;
}
