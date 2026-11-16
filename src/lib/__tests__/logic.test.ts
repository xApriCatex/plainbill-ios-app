/// <reference types="jest" />
// The invoice logic: money, numbering, documents, backups, the spreadsheet, free sends, the PDF page.
import { cell, csv, exportBackup, NEWER, NOT_BACKUP, readBackup, restored } from '../backup';
import * as m from '../money';
import { dayOf, emptyBusiness, isoDay, MAX_DAY, MIN_DAY, nextNumber, shownClient, type Data } from '../model';
import * as ops from '../ops';
import { esc, fileName, pdfHtml } from '../pdf';
import * as sends from '../sends';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const today = dayOf(new Date(2026, 10, 6));

function fresh(): Data {
  return { business: { ...emptyBusiness('USD'), name: 'Acme Plumbing', paymentNotes: 'Pay by bank transfer', defaultTaxRate: 8250 }, clients: [], docs: [], items: [] };
}

describe('money', () => {
  it('reads what people type, in either convention', () => {
    expect(m.parseCents('12.34', '.')).toBe(1234);
    expect(m.parseCents('12,34', ',')).toBe(1234);
    expect(m.parseCents('1,250', '.')).toBe(125000);
    expect(m.parseCents('1.250', ',')).toBe(125000);
    expect(m.parseCents('1,250.50', ',')).toBe(125050);
    expect(m.parseCents('1.250,50', '.')).toBe(125050);
    expect(m.parseCents('12,5', '.')).toBe(1250);
    expect(m.parseCents(' 1 250,50 ', ',')).toBe(125050);
    expect(m.parseCents('-20', '.')).toBe(-2000);
    expect(m.parseCents('.5', '.')).toBe(50);
    expect(m.parseCents('0.005', '.')).toBeNull(); // more decimals than a price holds: refused, not rounded
    expect(m.parseCents('0.004', '.')).toBeNull();
    expect(m.parseCents('-0.005', '.')).toBeNull();
    expect(m.parseCents('1,2,3', '.')).toBeNull();
    expect(m.parseCents('abc', '.')).toBeNull();
    expect(m.parseCents('', '.')).toBeNull();
    expect(m.parseCents('100000000.00', '.')).toBe(m.MAX_CENTS);
    expect(m.parseCents('100000000.01', '.')).toBeNull();
    expect(m.parseMilli('1.5', '.')).toBe(1500);
    expect(m.parseMilli('-1', '.')).toBeNull();
    expect(m.parseRate('8.25', '.')).toBe(8250);
    expect(m.parseRate('10000.001', '.')).toBeNull();
  });

  it('adds up to the cent, discount first, tax on what is left', () => {
    const t = m.totals([{ qtyMilli: 1500, unitCents: 3333 }, { qtyMilli: 1000, unitCents: 10000 }], 10000, 8250);
    // 49.995 -> 50.00 ; subtotal 150.00 ; discount 15.00 ; net 135.00 ; tax 11.1375 -> 11.14
    expect(t).toEqual({ subtotal: 15000n, discount: 1500n, tax: 1114n, total: 14614n });
    expect(m.lineTotal(1500, -3333)).toBe(-5000n);
  });

  it('never loses a cent on the largest totals', () => {
    const lines = Array.from({ length: 50 }, () => ({ qtyMilli: m.MAX_MILLI, unitCents: m.MAX_CENTS }));
    const t = m.totals(lines, 0, m.MAX_RATE);
    expect(t.subtotal).toBe(50n * 100_000n * 10_000_000_000n);
    expect(t.total).toBe(t.subtotal * 101n);
    expect(m.plainCents(t.total)).toMatch(/^\d+\.00$/);
    expect(m.format(t.total, 'USD', 'en-US')).toContain('$');
  });

  it('writes amounts plainly and in currency', () => {
    expect(m.plainCents(-2000)).toBe('-20.00');
    expect(m.plainCents(5)).toBe('0.05');
    expect(m.plainMilli(1500)).toBe('1.5');
    expect(m.plainMilli(1000)).toBe('1');
    expect(m.plainRate(8250)).toBe('8.25');
    expect(m.format(123456, 'USD', 'en-US')).toBe('$1,234.56');
    expect(m.format(123456, 'XYZ1', 'en-US')).toBe('XYZ1 1234.56');
    expect(m.editText('12.5', ',')).toBe('12,5');
  });
});

describe('numbering', () => {
  it('goes one past the highest number, never reusing a deleted one', () => {
    expect(nextNumber('INV', [], 0)).toBe(1);
    let d = fresh();
    d = ops.newDoc(d, 'INV', today).data;
    d = ops.newDoc(d, 'INV', today).data;
    expect(d.docs.map(x => x.number)).toEqual(['INV-0001', 'INV-0002']);
    d = ops.deleteDoc(d, d.docs[1].id);
    d = ops.newDoc(d, 'INV', today).data;
    expect(d.docs.map(x => x.number)).toEqual(['INV-0001', 'INV-0003']);
    d = ops.newDoc(d, 'EST', today).data;
    expect(d.docs.at(-1)!.number).toBe('EST-0001');
    // a number typed in by hand moves the counter on
    d = ops.editDoc(d, d.docs[0].id, { number: 'INV-0041' });
    d = ops.newDoc(d, 'INV', today).data;
    expect(d.docs.at(-1)!.number).toBe('INV-0042');
  });
});

describe('documents', () => {
  it('starts an invoice with the business defaults', () => {
    const { data, id } = ops.newDoc(fresh(), 'INV', today);
    const doc = data.docs.find(x => x.id === id)!;
    expect(doc).toMatchObject({ dueDay: today + 14, taxRate: 8250, notes: 'Pay by bank transfer', currency: 'USD', status: 'DRAFT' });
    expect(data.items.filter(i => i.docId === id)).toHaveLength(1);
    const est = ops.newDoc(data, 'EST', today);
    expect(est.data.docs.find(x => x.id === est.id)).toMatchObject({ dueDay: today + 30, notes: '' });
  });

  it('turns an estimate into an invoice and keeps the estimate', () => {
    let d = fresh();
    const e = ops.newDoc(d, 'EST', today - 10);
    d = ops.editDoc(e.data, e.id, { notes: 'Valid for 30 days' });
    d = ops.editItem(d, d.items[0].id, { description: 'Fix sink', unitCents: 12000 });
    const r = ops.convertToInvoice(d, e.id, today)!;
    const inv = r.data.docs.find(x => x.id === r.id)!;
    expect(inv).toMatchObject({ kind: 'INV', number: 'INV-0001', status: 'DRAFT', issueDay: today, dueDay: today + 14, fromEstimateId: e.id });
    expect(inv.notes).toBe('Valid for 30 days\n\nPay by bank transfer');
    expect(r.data.items.filter(i => i.docId === r.id).map(i => i.description)).toEqual(['Fix sink']);
    expect(r.data.docs.find(x => x.id === e.id)!.status).toBe('CONVERTED');
    expect(ops.convertToInvoice(r.data, r.id, today)).toBeNull(); // not an estimate
  });

  it('duplicates with a new number and the same payment terms', () => {
    let d = ops.newDoc(fresh(), 'INV', today - 5).data;
    d = ops.setStatus(d, d.docs[0].id, 'PAID');
    const r = ops.duplicate(d, d.docs[0].id, today)!;
    const c = r.data.docs.find(x => x.id === r.id)!;
    expect(c).toMatchObject({ number: 'INV-0002', status: 'DRAFT', issueDay: today, dueDay: today + 14 });
  });

  it('keeps the client as they were when sent', () => {
    let d = fresh();
    const c = ops.newClient(d, { name: 'Jane Doe', email: 'jane@example.com' });
    const r = ops.newDoc(c.data, 'INV', today);
    d = ops.setClient(r.data, r.id, c.id);
    d = ops.setStatus(d, r.id, 'SENT');
    d = ops.editClient(d, c.id, { name: 'Jane Smith' });
    const doc = d.docs.find(x => x.id === r.id)!;
    expect(shownClient(doc, d.clients)?.name).toBe('Jane Doe');
    d = ops.deleteClient(d, c.id);
    expect(shownClient(d.docs.find(x => x.id === r.id)!, d.clients)?.name).toBe('Jane Doe');
    expect(d.docs).toHaveLength(1);
  });

  it('a draft follows the client as they are now', () => {
    const c = ops.newClient(fresh(), { name: 'Jane Doe' });
    const r = ops.newDoc(c.data, 'INV', today);
    let d = ops.setClient(r.data, r.id, c.id);
    d = ops.editClient(d, c.id, { name: 'Jane Smith' });
    expect(shownClient(d.docs[0], d.clients)?.name).toBe('Jane Smith');
  });

  it('throws away a new document left empty, but not one with anything in it', () => {
    const r = ops.newDoc(fresh(), 'INV', today);
    expect(ops.dropIfEmpty(r.data, r.id).docs).toHaveLength(0);
    expect(ops.dropIfEmpty(r.data, r.id).items).toHaveLength(0);
    const typed = ops.editItem(r.data, r.data.items[0].id, { description: 'x' });
    expect(ops.dropIfEmpty(typed, r.id).docs).toHaveLength(1);
    // the number goes back, so the next one is not INV-0002
    const again = ops.newDoc(ops.dropIfEmpty(r.data, r.id), 'INV', today);
    expect(again.data.docs[0].number).toBe(r.data.docs[0].number);
    // but not when a later number was handed out after it
    const later = ops.newDoc(r.data, 'INV', today);
    const dropped = ops.dropIfEmpty(later.data, r.id);
    expect(ops.newDoc(dropped, 'INV', today).data.docs.at(-1)!.number).toBe('INV-0003');
  });

  it('suggests things sold before, with their price', () => {
    let d = ops.newDoc(fresh(), 'INV', today).data;
    d = ops.editItem(d, d.items[0].id, { description: 'Fix leaking tap', unitCents: 8000 });
    d = ops.addItem(d, d.docs[0].id, { description: 'Call-out fee', unitCents: 4500 }).data;
    d = ops.addItem(d, d.docs[0].id, { description: 'fix leaking tap', unitCents: 9000 }).data;
    const s = ops.suggestions(d, 'fix');
    expect(s).toHaveLength(1);
    expect(ops.suggestions(d, 'fee')).toEqual([{ description: 'Call-out fee', unitCents: 4500 }]);
    expect(ops.suggestions(d, 'f')).toEqual([]);
  });

  it('removes a blank client on leave, never one with details', () => {
    const c = ops.newClient(fresh());
    expect(ops.dropClientIfBlank(c.data, c.id).clients).toHaveLength(0);
    const named = ops.editClient(c.data, c.id, { phone: '555' });
    expect(ops.dropClientIfBlank(named, c.id).clients).toHaveLength(1);
  });
});

function sample(): Data {
  let d = fresh();
  const c = ops.newClient(d, { name: '=SUM(A1)', address: '1 Main St\nSpringfield' });
  d = c.data;
  const a = ops.newDoc(d, 'INV', today);
  d = ops.setClient(a.data, a.id, c.id);
  d = ops.editItem(d, d.items[0].id, { description: 'Work, "rush"', qtyMilli: 2000, unitCents: 5000 });
  d = ops.setStatus(d, a.id, 'SENT');
  d = ops.newDoc(d, 'EST', today).data;
  return d;
}

describe('backup', () => {
  it('round-trips everything, logo included', () => {
    const d = sample();
    const text = exportBackup(d, PNG, 1);
    const c = readBackup(text);
    expect(c.summary).toBe('1 invoices, 1 estimates, 1 clients');
    expect(c.logo).toBe(PNG);
    expect(c.data.docs).toEqual(d.docs);
    expect(c.data.items).toEqual(d.items);
    expect(c.data.clients).toEqual(d.clients);
  });

  it('refuses foreign, newer and damaged files with a plain reason', () => {
    const good = JSON.parse(exportBackup(sample(), null));
    const bad = (f: (o: any) => void) => {
      const o = structuredClone(good);
      f(o);
      return () => readBackup(JSON.stringify(o));
    };
    expect(() => readBackup('not json')).toThrow(NOT_BACKUP);
    expect(bad(o => (o.app = 'other'))).toThrow(NOT_BACKUP);
    expect(bad(o => (o.version = 2))).toThrow(NEWER);
    expect(bad(o => (o.docs[0].kind = 'X'))).toThrow(/unknown document type/);
    expect(bad(o => (o.items[0].docId = 999))).toThrow(/missing documents/);
    expect(bad(o => (o.docs[0].clientId = 999))).toThrow(/missing documents/);
    expect(bad(o => (o.items[1].id = o.items[0].id))).toThrow(/out of range/);
    expect(bad(o => (o.docs[0].issueDay = MAX_DAY + 1))).toThrow(/out of range/);
    expect(bad(o => (o.docs[0].dueDay = MIN_DAY - 1))).toThrow(/out of range/);
    expect(bad(o => (o.docs[0].taxRate = -1))).toThrow(/out of range/);
    expect(bad(o => (o.items[0].qtyMilli = m.MAX_MILLI + 1))).toThrow(/out of range/);
    expect(bad(o => (o.items[0].unitCents = 1.5))).toThrow(/damaged/);
    expect(bad(o => delete o.docs[0].notes)).toThrow(/damaged/);
    expect(bad(o => (o.business.lastInvoiceNo = 1e10))).toThrow(/out of range/);
    expect(bad(o => (o.business.logo = 'aGVsbG8gd29ybGQgaGVsbG8='))).toThrow(/logo is not a picture/);
  });

  it('reads a backup made by Android Plainbill', () => {
    const android = `{"app":"plainbill","version":1,"madeAt":1762400000000,"business":{"name":"Acme","address":"","email":"a@b.c","phone":"","currency":"GBP","defaultTaxBp":2000,"paymentNotes":"","lastInvoiceNo":7,"lastEstimateNo":2,"logo":null},"clients":[{"id":1,"name":"Bob","email":"","phone":"","address":""}],"docs":[{"id":3,"kind":"INV","number":"INV-0007","clientId":1,"issueDay":20398,"dueDay":20412,"status":"PAID","taxBp":2000,"discountBp":0,"notes":"","fromEstimateId":null,"updatedAt":1762400000000,"currency":"GBP","snapName":"Bob","snapEmail":"","snapPhone":"","snapAddress":""}],"items":[{"id":9,"docId":3,"position":0,"description":"Garden","qtyMilli":1000,"unitCents":15000}]}`;
    const c = readBackup(android);
    expect(c.summary).toBe('1 invoices, 0 estimates, 1 clients');
    // restoring never lowers the counters this phone already reached
    const mine = { ...fresh(), business: { ...fresh().business, lastInvoiceNo: 12 } };
    const r = restored(mine, c, null);
    expect(r.business.lastInvoiceNo).toBe(12);
    expect(r.business.lastEstimateNo).toBe(2);
    expect(r.business.currency).toBe('GBP');
  });
});

describe('spreadsheet', () => {
  it('quotes cells and defuses formulas, but keeps negative amounts as numbers', () => {
    expect(cell('-20.00')).toBe('-20.00');
    expect(cell('=SUM(A1)')).toBe(`"'=SUM(A1)"`);
    expect(cell('-x')).toBe(`"'-x"`);
    expect(cell('a,b')).toBe('"a,b"');
    expect(cell('say "hi"')).toBe('"say ""hi"""');
    expect(cell('')).toBe('');
  });

  it('writes one row per document', () => {
    const out = csv(sample());
    const rows = out.split('\r\n');
    expect(rows[0]).toBe('Type,Number,Status,Client,Issued,Due,Currency,Subtotal,Discount,Tax,Total');
    expect(rows[1]).toBe(`Estimate,EST-0001,draft,,${isoDay(today)},${isoDay(today + 30)},USD,0.00,0.00,0.00,0.00`);
    expect(rows[2]).toBe(`Invoice,INV-0001,sent,"'=SUM(A1)",${isoDay(today)},${isoDay(today + 14)},USD,100.00,0.00,8.25,108.25`);
    expect(out.endsWith('\r\n')).toBe(true);
  });
});

describe('free sends', () => {
  const nov = new Date(2026, 10, 20);
  it('allows three invoices a month, and re-sending one is free', () => {
    let s: string[] = [];
    for (const n of ['INV-0001', 'INV-0002', 'INV-0003']) {
      expect(sends.canSend(s, false, nov, n)).toBe(true);
      s = sends.countSend(s, nov, n);
    }
    expect(sends.left(s, nov)).toBe(0);
    expect(sends.canSend(s, false, nov, 'INV-0004')).toBe(false);
    expect(sends.canSend(s, false, nov, 'INV-0002')).toBe(true);
    expect(sends.countSend(s, nov, 'INV-0002')).toHaveLength(3);
    expect(sends.canSend(s, true, nov, 'INV-0004')).toBe(true);
    const dec = new Date(2026, 11, 1);
    expect(sends.canSend(s, false, dec, 'INV-0004')).toBe(true);
    expect(sends.refillDate(nov)).toEqual(new Date(2026, 11, 1));
  });

  it('remembers every counted month', () => {
    let s: string[] = [];
    for (let i = 0; i < 30; i++) s = sends.countSend(s, new Date(2024, i, 5), `INV-${i}`);
    expect(new Set(s.map(k => k.slice(0, 7))).size).toBe(30);
    expect(s.at(-1)).toBe('2026-06:INV-29');
    expect(sends.parseSent('garbage')).toEqual([]);
    expect(sends.parseSent('["2026-11:INV-0001", 5, "x"]')).toEqual(['2026-11:INV-0001']);
  });
});

describe('pdf', () => {
  it('lays out the document and escapes everything typed', () => {
    let d = sample();
    d = { ...d, business: { ...d.business, name: 'Acme <b>Plumbing</b>' } };
    const inv = d.docs.find(x => x.kind === 'INV')!;
    d = ops.addItem(d, inv.id).data; // a blank line is left off
    const html = pdfHtml(d, inv.id, `data:image/png;base64,${PNG}`, 'en-US');
    expect(html).toContain('INVOICE');
    expect(html).toContain('Bill to');
    expect(html).toContain('Acme &lt;b&gt;Plumbing&lt;/b&gt;');
    expect(html).toContain('Work, &quot;rush&quot;');
    expect(html).toContain('<bdi>1 Main St</bdi><br><bdi>Springfield</bdi>');
    expect(html).toContain('$108.25');
    expect(html).toContain('Tax 8.25%');
    expect((html.match(/<tr>\n  <td class="desc">/g) ?? []).length).toBe(1);
    expect(html).toContain('<img class="logo"');
    const est = d.docs.find(x => x.kind === 'EST')!;
    expect(pdfHtml(d, est.id, null, 'en-US')).toContain('Valid until');
    expect(esc(`<'&">`)).toBe('&lt;&#39;&amp;&quot;&gt;');
    expect(fileName(inv, 'A/B: C')).toBe('Invoice INV-0001 A B C.pdf');
  });
});
