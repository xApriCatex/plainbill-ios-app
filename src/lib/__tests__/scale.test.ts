/// <reference types="jest" />
// Rules 42g/42j, pass B9: a busy sole trader's ten years in the shape the app really makes them. Not uniform rows:
// mixed currencies (yen and dinar take the slow formatting path), 1 to 40 lines, credits, discounts, deleted
// documents leaving gaps in the ids, estimates converted to invoices, long notes. Timings take the fastest of
// several runs so a busy PC does not fail them; budgets are a fifth of what a phone may take (phones run this
// kind of code about 3-5x slower than this PC), so each stays under a second on an older iPhone.
import { csv, exportBackup, readBackup } from '../backup';
import { format } from '../money';
import { docTotals, emptyBusiness, linesByDoc, type Data, type Doc, type Item } from '../model';
import { repairData } from '../repair';

const CURRENCIES = ['USD', 'USD', 'USD', 'EUR', 'GBP', 'JPY', 'INR', 'KWD'];
const DOCS = 5000;

function book(): Data {
  const docs: Doc[] = [];
  const items: Item[] = [];
  let id = 1;
  let inv = 0;
  let est = 0;
  let seed = 7;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) % n);
  for (let k = 0; k < DOCS; k++) {
    if (rnd(10) === 0) id += 1 + rnd(5); // deleted documents leave gaps
    const kind = rnd(4) === 0 ? 'EST' : 'INV';
    const number = kind === 'EST' ? `EST-${String(++est).padStart(4, '0')}` : `INV-${String(++inv).padStart(4, '0')}`;
    const currency = CURRENCIES[rnd(CURRENCIES.length)]!;
    const docId = id++;
    const issueDay = 17_000 + Math.floor((k * 3650) / DOCS);
    docs.push({
      id: docId, kind, number, clientId: null, issueDay, dueDay: issueDay + 14,
      status: kind === 'EST' ? (rnd(3) === 0 ? 'CONVERTED' : 'SENT') : (['DRAFT', 'SENT', 'PAID', 'PAID'] as const)[rnd(4)]!,
      taxRate: [0, 5000, 8250, 8875, 10000, 20000, 21000][rnd(7)]!, discountRate: rnd(5) === 0 ? 2500 * rnd(20) : 0,
      notes: rnd(3) === 0 ? 'Thank you for your business.\nPayment within 14 days by bank transfer to the account below.' : '',
      fromEstimateId: null, updatedAt: 1_700_000_000_000 + k, currency,
      snapName: `Client ${rnd(400)}`, snapEmail: '', snapPhone: '', snapAddress: '12 High Street\nSpringfield',
    } as Doc);
    const lines = 1 + (rnd(8) === 0 ? rnd(40) : rnd(6));
    for (let j = 0; j < lines; j++) {
      const credit = rnd(25) === 0;
      items.push({
        id: id++, docId, position: j, description: credit ? 'Credit for earlier visit' : `Labour, ${['kitchen', 'bathroom', 'garden'][rnd(3)]} (day ${j + 1})`,
        qtyMilli: [1000, 2500, 500, 333, 12_000][rnd(5)]!, unitCents: (credit ? -1 : 1) * (1 + rnd(250_000)),
      });
    }
  }
  return { business: { ...emptyBusiness('USD'), name: 'Oak Lane Carpentry' }, clients: [], docs, items, lastId: id };
}

function fastest(runs: number, f: () => void): number {
  let best = Infinity;
  for (let r = 0; r < runs; r++) {
    const t = performance.now();
    f();
    best = Math.min(best, performance.now() - t);
  }
  return best;
}

describe('42j/B9: five thousand realistic documents', () => {
  const data = book();
  const shown = new Map<number, bigint>();

  it('the Home list totals (rebuilt on every change) take under 150 ms', () => {
    expect(data.items.length).toBeGreaterThan(20_000);
    const ms = fastest(5, () => {
      const byDoc = linesByDoc(data.items);
      for (const d of data.docs) shown.set(d.id, docTotals(d, byDoc.get(d.id) ?? []).total);
    });
    expect(shown.size).toBe(DOCS);
    expect(ms).toBeLessThan(150);
  });

  it('formatting a screenful of mixed-currency rows takes under 20 ms', () => {
    const rows = data.docs.slice(0, 40);
    expect(fastest(5, () => rows.forEach(d => format(shown.get(d.id)!, d.currency)))).toBeLessThan(20);
  });

  it('opening the saved book (record-by-record repair) takes under 400 ms and repairs nothing', () => {
    const text = JSON.stringify({ v: 1, ...data });
    let fixed = -1;
    expect(fastest(3, () => (fixed = repairData(JSON.parse(text), 'USD', 20_000)!.fixed))).toBeLessThan(400);
    expect(fixed).toBe(0);
  });

  it('the backup and the spreadsheet of everything take under 600 ms each, and the backup reads back whole', () => {
    let b = '';
    const tb = fastest(3, () => (b = exportBackup(data, null, 1_762_560_000_000)));
    const tc = fastest(3, () => void csv(data));
    expect(fastest(3, () => void readBackup(b))).toBeLessThan(600);
    expect(tb).toBeLessThan(600);
    expect(tc).toBeLessThan(600);
    expect(readBackup(b).data.docs).toHaveLength(DOCS);
  });
});
