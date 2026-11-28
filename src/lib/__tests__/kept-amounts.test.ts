/// <reference types="jest" />
// Codex read 2026-11-28, finding 2: 1.0.2 rounds each line to the currency's smallest coin (whole yen), 1.0.1 rounded
// to the cent. A yen invoice issued in 1.0.1 must keep the amount it was issued with after the update: on screen, in
// the PDF, the spreadsheet and a backup. New work, and a copy made as new work, use whole yen.
import { exportBackup, readBackup, csv } from '../backup';
import { docTotals, type Data } from '../model';
import { duplicate, newDoc, addItem } from '../ops';
import { repairData } from '../repair';
import { roundingOf } from '../model';
import { lineTotal } from '../money';

const OLD = {
  business: { name: 'Acme', address: '', email: '', phone: '', currency: 'JPY', defaultTaxBp: 0, paymentNotes: '', lastInvoiceNo: 1, lastEstimateNo: 0, logo: null },
  clients: [],
  docs: [{ id: 1, kind: 'INV', number: 'INV-0001', clientId: null, issueDay: 20400, dueDay: 20414, status: 'SENT', taxBp: 0, discountBp: 0, notes: '', fromEstimateId: null, updatedAt: 1, currency: 'JPY', snapName: '', snapEmail: '', snapPhone: '', snapAddress: '' }],
  items: [
    { id: 2, docId: 1, position: 1, description: 'a', qtyMilli: 500, unitCents: 100 },
    { id: 3, docId: 1, position: 2, description: 'b', qtyMilli: 500, unitCents: 100 },
  ],
};

function upgraded(): Data {
  const r = repairData(JSON.parse(JSON.stringify(OLD)), 'JPY', 20400);
  if (!r) throw new Error('not read');
  expect(r.fixed).toBe(0);
  return r.data;
}

describe('an update never changes the amount on a saved invoice', () => {
  it('a yen invoice saved by 1.0.1 keeps its ¥1 total', () => {
    const data = upgraded();
    expect(docTotals(data.docs[0], data.items).total).toBe(100n);
    const d = data.docs[0];
    expect(lineTotal(500, 100, roundingOf(d))).toBe(50n);
  });
  it('the saved file keeps it across the next start', () => {
    const data = upgraded();
    const again = repairData(JSON.parse(JSON.stringify(data)), 'JPY', 20400)!;
    expect(again.fixed).toBe(0);
    expect(docTotals(again.data.docs[0], again.data.items).total).toBe(100n);
  });
  it('a backup made now, and a 1.0.1 backup, restore with the same amount', () => {
    const data = upgraded();
    const back = readBackup(exportBackup(data, null), 'JPY');
    expect(docTotals(back.data.docs[0], back.data.items).total).toBe(100n);
    const old = readBackup(JSON.stringify({ app: 'plainbill', version: 1, madeAt: 1, sent: [], ...OLD }), 'JPY');
    expect(docTotals(old.data.docs[0], old.data.items).total).toBe(100n);
    expect(csv(data)).toContain('1');
  });
  it('a copy made as new work, and a new invoice, use whole yen', () => {
    const data = upgraded();
    const copy = duplicate(data, 1, 20500)!;
    const doc = copy.data.docs.find(d => d.id === copy.id)!;
    expect(docTotals(doc, copy.data.items).total).toBe(200n);
    const fresh = newDoc(data, 'INV', 20500);
    let d2 = fresh.data;
    d2 = addItem(d2, fresh.id, { description: 'x', qtyMilli: 500, unitCents: 100 }).data;
    d2 = addItem(d2, fresh.id, { description: 'y', qtyMilli: 500, unitCents: 100 }).data;
    const nd = d2.docs.find(d => d.id === fresh.id)!;
    expect(docTotals(nd, d2.items).total).toBe(200n);
  });
});
