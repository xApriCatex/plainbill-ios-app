/// <reference types="jest" />
// Faults the outside tester (Codex) found that no earlier test caught. Each test fails on the old code.
import { exportBackup, readBackup } from '../backup';
import { dayOf, docTotals, emptyBusiness, linesByDoc, type Data } from '../model';
import * as ops from '../ops';
import { pdfHtml } from '../pdf';

const today = dayOf(new Date(2026, 10, 6));
const fresh = (): Data => ({ business: { ...emptyBusiness('USD'), name: 'Acme Plumbing' }, clients: [], docs: [], items: [] });

it('an estimate turned into an invoice before it was sent keeps its client as they were', () => {
  let d = fresh();
  const c = ops.newClient(d, { name: 'Alice', email: 'a@x.com' });
  const e = ops.newDoc(c.data, 'EST', today);
  d = ops.setClient(e.data, e.id, c.id);
  d = ops.convertToInvoice(d, e.id, today)!.data;
  d = ops.editClient(d, c.id, { name: 'Alice Smith' });
  d = ops.deleteClient(d, c.id);
  const est = d.docs.find(x => x.id === e.id)!;
  expect(est).toMatchObject({ status: 'CONVERTED', snapName: 'Alice', snapEmail: 'a@x.com' });
  expect(pdfHtml(d, est.id, null, 'en-US')).toContain('Alice');
});

it('a past price is only offered on a document in the same money', () => {
  let d = fresh();
  const a = ops.newDoc(d, 'INV', today);
  d = ops.editItem(a.data, a.data.items[0].id, { description: 'Tiling', unitCents: 10000 });
  d = { ...d, business: { ...d.business, currency: 'EUR' } };
  const b = ops.newDoc(d, 'INV', today);
  expect(b.data.docs.find(x => x.id === b.id)!.currency).toBe('EUR');
  expect(ops.suggestions(b.data, 'til', undefined, 4, 'EUR')).toEqual([]);
  expect(ops.suggestions(b.data, 'til', undefined, 4, 'USD')).toEqual([{ description: 'Tiling', unitCents: 10000 }]);
});

it('a backup carries the invoices already counted, and old or Android backups carry none', () => {
  const d = ops.newDoc(fresh(), 'INV', today).data;
  const c = readBackup(exportBackup(d, null, 1, ['2026-11:INV-0001']));
  expect(c.sent).toEqual(['2026-11:INV-0001']);
  // A damaged list refuses the whole file (rule 40p), never drops entries in silence.
  expect(() => readBackup(exportBackup(d, null, 1, ['2026-11:INV-0001', 'junk']))).toThrow(/damaged/);
  const old = JSON.parse(exportBackup(d, null, 1));
  delete old.sent;
  expect(readBackup(JSON.stringify(old)).sent).toEqual([]);
  expect(() => readBackup(JSON.stringify({ ...old, sent: 'nonsense' }))).toThrow(/damaged/);
});

it('a backup holds every field of every row, not just the right counts', () => {
  let d = fresh();
  const c = ops.newClient(d, { name: 'Bo', email: 'bo@x.com', phone: '555', address: '1 Road' });
  const e = ops.newDoc(c.data, 'EST', today);
  d = ops.setClient(e.data, e.id, c.id);
  d = ops.editItem(d, d.items[0].id, { description: 'Pipe', unitCents: 4550, qtyMilli: 2500 });
  d = ops.editDoc(d, e.id, { notes: 'Thanks', taxRate: 8250, discountRate: 5000 });
  d = ops.convertToInvoice(d, e.id, today)!.data;
  const back = readBackup(exportBackup(d, null)).data;
  expect(back.clients).toEqual(d.clients);
  expect(back.docs).toEqual(d.docs);
  expect(back.items).toEqual(d.items);
  expect({ ...back.business, logo: null }).toEqual({ ...d.business, logo: null });
});

it('a book of 5,000 documents and 50,000 lines totals in well under a second', () => {
  const docs: Data['docs'] = [];
  const items: Data['items'] = [];
  const base = ops.newDoc(fresh(), 'INV', today).data.docs[0];
  for (let i = 1; i <= 5000; i++) {
    docs.push({ ...base, id: i, number: `INV-${i}` });
    for (let j = 0; j < 10; j++) items.push({ id: i * 10 + j, docId: i, position: j, description: 'x', qtyMilli: 1000, unitCents: 100 });
  }
  const t = Date.now();
  const byDoc = linesByDoc(items);
  const sum = docs.reduce((s, d) => s + Number(docTotals(d, byDoc.get(d.id) ?? []).total), 0);
  expect(Date.now() - t).toBeLessThan(500);
  expect(sum).toBe(5000 * 10 * 100);
});
