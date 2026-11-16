/// <reference types="jest" />
// The edges: the largest amounts, month and year turns, odd backups, odd names, odd typing.
import { cell, csv, exportBackup, NEWER, NOT_BACKUP, readBackup, restored } from '../backup';
import * as m from '../money';
import { dayOf, emptyBusiness, MAX_DAY, MAX_NO, nextNumber, type Data, type Doc } from '../model';
import * as ops from '../ops';
import { esc, fileName, pdfHtml } from '../pdf';
import * as sends from '../sends';

const today = dayOf(new Date(2026, 10, 6));

function fresh(): Data {
  return { business: { ...emptyBusiness('USD'), name: 'Acme', paymentNotes: 'Pay by transfer' }, clients: [], docs: [], items: [] };
}

function withInvoice(): { data: Data; id: number } {
  const r = ops.newDoc(fresh(), 'INV', today, 1);
  const item = r.data.items[0]!;
  return { id: r.id, data: ops.editItem(r.data, item.id, { description: 'Tiling', qtyMilli: 2000, unitCents: 5000 }) };
}

describe('money at the limits', () => {
  it('takes the largest price and refuses one cent more', () => {
    expect(m.parseCents('100000000', '.')).toBe(m.MAX_CENTS);
    expect(m.parseCents('100,000,000.00', '.')).toBe(m.MAX_CENTS);
    expect(m.parseCents('100000000.01', '.')).toBeNull();
    expect(m.parseMilli('100000', '.')).toBe(m.MAX_MILLI);
    expect(m.parseMilli('100000.001', '.')).toBeNull();
  });

  it('refuses what is not a number', () => {
    for (const t of ['', '   ', 'abc', '1e5', '1.2.3', '--1', '1-', '$5', '1,2,000', 'NaN', 'Infinity']) {
      expect(m.parseCents(t, '.')).toBeNull();
    }
    expect(m.parseMilli('-1', '.')).toBeNull();
    expect(m.parseRate('-1', '.')).toBeNull();
  });

  it('adds a thousand of the largest lines without losing a cent', () => {
    const lines = Array.from({ length: 1000 }, () => ({ qtyMilli: m.MAX_MILLI, unitCents: m.MAX_CENTS }));
    const t = m.totals(lines, 0, 25_000);
    const sub = 1000n * 100_000n * 10_000_000_000n;
    expect(t.subtotal).toBe(sub);
    expect(t.tax).toBe(sub / 4n);
    expect(t.total).toBe(sub + sub / 4n);
    expect(m.plainCents(t.total)).toBe('12500000000000000.00');
    expect(m.format(t.total, 'USD', 'en-US')).toBe('$12,500,000,000,000,000.00');
  });

  it('rounds half away from zero for credits too', () => {
    expect(m.lineTotal(1500, 1)).toBe(2n); // 1.5 cents
    expect(m.lineTotal(1500, -1)).toBe(-2n);
    expect(m.lineTotal(1, 1)).toBe(0n);
    const t = m.totals([{ qtyMilli: 1000, unitCents: -2000 }], 0, 10_000);
    expect(t.total).toBe(-2200n);
  });

  it('a 100% discount leaves nothing to tax', () => {
    const t = m.totals([{ qtyMilli: 1000, unitCents: 9999 }], 100_000, 20_000);
    expect(t.discount).toBe(9999n);
    expect(t.tax).toBe(0n);
    expect(t.total).toBe(0n);
  });

  it('a currency code the phone does not know still shows the amount', () => {
    expect(m.isCurrency('UDS')).toBe(false);
    expect(m.isCurrency('EUR')).toBe(true);
    expect(m.isCurrency('usd')).toBe(false);
    expect(m.format(1234, 'not-a-code', 'en-US')).toBe('not-a-code 12.34');
  });
});

describe('free sends across month and year turns', () => {
  const dec = new Date(2026, 11, 31, 23, 59);
  const jan = new Date(2027, 0, 1, 0, 1);

  it('three in December, then January starts fresh on the 1st', () => {
    let sent: string[] = [];
    for (const n of ['INV-0001', 'INV-0002', 'INV-0003']) sent = sends.countSend(sent, dec, n);
    expect(sends.canSend(sent, false, dec, 'INV-0004')).toBe(false);
    expect(sends.refillDate(dec)).toEqual(new Date(2027, 0, 1));
    expect(sends.canSend(sent, false, jan, 'INV-0004')).toBe(true);
    expect(sends.left(sent, jan)).toBe(3);
  });

  it('sending the same invoice again is free and not counted twice', () => {
    let sent: string[] = [];
    for (const n of ['INV-0001', 'INV-0002', 'INV-0003']) sent = sends.countSend(sent, dec, n);
    expect(sends.canSend(sent, false, dec, 'INV-0002')).toBe(true);
    expect(sends.countSend(sent, dec, 'INV-0002')).toHaveLength(3);
  });

  it('Unlimited always sends', () => {
    let sent: string[] = [];
    for (let i = 1; i <= 50; i++) sent = sends.countSend(sent, dec, `INV-${i}`);
    expect(sends.canSend(sent, true, dec, 'INV-0099')).toBe(true);
  });

  it('re-sending an invoice from years ago is still free', () => {
    let sent: string[] = [];
    for (let i = 0; i < 40; i++)
      for (let j = 0; j < 3; j++) sent = sends.countSend(sent, new Date(2024, i, 15), `INV-${i}-${j}`);
    const later = new Date(2024, 39, 20);
    expect(sends.left(sent, later)).toBe(0);
    expect(sends.canSend(sent, false, later, 'INV-0-1')).toBe(true);
    expect(sends.countSend(sent, later, 'INV-0-1')).toHaveLength(sent.length);
  });

  it('a damaged record counts as nothing sent, never a crash', () => {
    expect(sends.parseSent('not json')).toEqual([]);
    expect(sends.parseSent('{"a":1}')).toEqual([]);
    expect(sends.parseSent('[1, null, "x", "2026-11:INV-0001"]')).toEqual(['2026-11:INV-0001']);
    expect(sends.parseSent(null)).toEqual([]);
  });
});

describe('numbers', () => {
  it('never hands out a number already used, even one typed by hand', () => {
    const docs = [{ kind: 'INV', number: 'INV-0042' }, { kind: 'INV', number: 'INV-12a' }, { kind: 'EST', number: 'EST-0900' }] as Doc[];
    expect(nextNumber('INV', docs, 7)).toBe(43);
    expect(nextNumber('INV', docs, 100)).toBe(101);
    expect(nextNumber('EST', docs, 0)).toBe(901);
    expect(nextNumber('INV', [], MAX_NO)).toBe(MAX_NO);
  });

  it('an empty document dropped after a later one keeps its number used', () => {
    const a = ops.newDoc(fresh(), 'INV', today);
    const b = ops.newDoc(a.data, 'INV', today);
    const out = ops.dropIfEmpty(b.data, a.id);
    expect(out.docs.map(d => d.number)).toEqual(['INV-0002']);
    expect(ops.newDoc(out, 'INV', today).data.docs.at(-1)!.number).toBe('INV-0003');
  });

  it('a document with words on it is never dropped', () => {
    const { data, id } = withInvoice();
    expect(ops.dropIfEmpty(data, id).docs).toHaveLength(1);
  });

  it('estimates and invoices count separately', () => {
    const a = ops.newDoc(fresh(), 'EST', today);
    const b = ops.newDoc(a.data, 'INV', today);
    expect(b.data.docs.map(d => d.number)).toEqual(['EST-0001', 'INV-0001']);
  });
});

describe('estimates, copies and clients', () => {
  it('turning an estimate into an invoice copies its lines and joins the notes', () => {
    const e = ops.newDoc(fresh(), 'EST', today);
    let data = ops.editDoc(e.data, e.id, { notes: 'Valid for materials in stock' });
    data = ops.editItem(data, data.items[0]!.id, { description: 'Backsplash', unitCents: 85000 });
    const r = ops.convertToInvoice(data, e.id, today + 3)!;
    const inv = r.data.docs.find(d => d.id === r.id)!;
    expect(inv.kind).toBe('INV');
    expect(inv.fromEstimateId).toBe(e.id);
    expect(inv.notes).toBe('Valid for materials in stock\n\nPay by transfer');
    expect(inv.dueDay).toBe(today + 17);
    expect(r.data.docs.find(d => d.id === e.id)!.status).toBe('CONVERTED');
    const lines = r.data.items.filter(i => i.docId === r.id);
    expect(lines.map(i => i.description)).toEqual(['Backsplash']);
    expect(new Set(r.data.items.map(i => i.id)).size).toBe(r.data.items.length);
  });

  it('an invoice cannot be turned into an invoice', () => {
    const { data, id } = withInvoice();
    expect(ops.convertToInvoice(data, id, today)).toBeNull();
    expect(ops.convertToInvoice(data, 999, today)).toBeNull();
  });

  it('a copy is a new draft with the same gap to its due date', () => {
    const { data, id } = withInvoice();
    let d = ops.editDoc(data, id, { dueDay: today + 30 });
    d = ops.setStatus(d, id, 'PAID');
    const r = ops.duplicate(d, id, today + 100)!;
    const copy = r.data.docs.find(x => x.id === r.id)!;
    expect(copy.status).toBe('DRAFT');
    expect(copy.number).toBe('INV-0002');
    expect(copy.dueDay).toBe(today + 130);
    const noDue = ops.duplicate(ops.editDoc(data, id, { dueDay: null }), id, today)!;
    expect(noDue.data.docs.at(-1)!.dueDay).toBeNull();
  });

  it('deleting a client keeps their documents', () => {
    const { data, id } = withInvoice();
    const c = ops.newClient(data, { name: 'Dana' });
    const linked = ops.setClient(c.data, id, c.id);
    const out = ops.deleteClient(linked, c.id);
    expect(out.docs).toHaveLength(1);
    expect(out.docs[0]!.clientId).toBeNull();
    expect(out.clients).toHaveLength(0);
  });

  it('a client left blank is dropped, one with only a phone number is kept', () => {
    const a = ops.newClient(fresh());
    expect(ops.dropClientIfBlank(a.data, a.id).clients).toHaveLength(0);
    const b = ops.newClient(fresh(), { phone: '555' });
    expect(ops.dropClientIfBlank(b.data, b.id).clients).toHaveLength(1);
  });

  it('earlier lines are offered only from two letters, once each, never the line being typed', () => {
    const { data, id } = withInvoice();
    let d = ops.addItem(data, id, { description: 'tiling', unitCents: 1 }).data;
    d = ops.addItem(d, id, { description: 'Retiling the shower', unitCents: 2 }).data;
    expect(ops.suggestions(d, 't')).toEqual([]);
    const s = ops.suggestions(d, 'til');
    expect(s.map(x => x.description.toLowerCase()).filter(x => x === 'tiling')).toHaveLength(1);
    expect(s.at(-1)!.description).toBe('Retiling the shower');
    expect(ops.suggestions(d, 'tiling')).toEqual([{ description: 'Retiling the shower', unitCents: 2 }]);
  });
});

describe('backups that are wrong', () => {
  const good = () => JSON.parse(exportBackup(withInvoice().data, null));

  it('refuses files that are not backups, or from a newer app', () => {
    expect(() => readBackup('')).toThrow(/empty/);
    expect(() => readBackup('[]')).toThrow(NOT_BACKUP);
    expect(() => readBackup('{"app":"other","version":1}')).toThrow(NOT_BACKUP);
    expect(() => readBackup(JSON.stringify({ ...good(), version: 99 }))).toThrow(NEWER);
  });

  it('refuses a backup whose lines point nowhere, or with values out of range', () => {
    const lost = good();
    lost.items[0].docId = 77;
    expect(() => readBackup(JSON.stringify(lost))).toThrow(/missing documents/);
    const far = good();
    far.docs[0].issueDay = MAX_DAY + 1;
    expect(() => readBackup(JSON.stringify(far))).toThrow(/out of range/);
    const twin = good();
    twin.items.push({ ...twin.items[0] });
    expect(() => readBackup(JSON.stringify(twin))).toThrow(/out of range/);
    const kind = good();
    kind.docs[0].kind = 'RECEIPT';
    expect(() => readBackup(JSON.stringify(kind))).toThrow(/unknown document/);
    const word = good();
    word.docs[0].taxRate = '8';
    expect(() => readBackup(JSON.stringify(word))).toThrow();
  });

  it('refuses a logo that is not a picture', () => {
    const b = good();
    b.business.logo = btoa('<script>alert(1)</script>');
    expect(() => readBackup(JSON.stringify(b))).toThrow(/not a picture/);
  });

  it('keeps accents, emoji and line breaks exactly', () => {
    const { data, id } = withInvoice();
    const words = 'Café — «crème» 🧱\nLine two';
    const d = ops.editDoc(data, id, { notes: words });
    const back = readBackup(exportBackup(d, null));
    expect(back.data.docs[0]!.notes).toBe(words);
  });

  it('restoring an older backup never reissues a number this phone already gave', () => {
    const old = readBackup(exportBackup(fresh(), null));
    let now = fresh();
    for (let i = 0; i < 5; i++) now = ops.newDoc(now, 'INV', today).data;
    const out = restored(now, old, null);
    expect(ops.newDoc(out, 'INV', today).data.docs.at(-1)!.number).toBe('INV-0006');
  });
});

describe('names and text that could break the PDF or spreadsheet', () => {
  it('a client or line written as HTML prints as words', () => {
    const { data, id } = withInvoice();
    const c = ops.newClient(data, { name: '<img src=x onerror=alert(1)>' });
    let d = ops.setClient(c.data, id, c.id);
    d = ops.editItem(d, d.items[0]!.id, { description: '</td></tr><script>x()</script>' });
    const html = pdfHtml(d, id, null, 'en-US');
    expect(html).not.toContain('<script>x()');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;');
    expect(esc(`"'&`)).toBe('&quot;&#39;&amp;');
  });

  it('file names lose slashes and stay short; no business name is fine', () => {
    const { data, id } = withInvoice();
    const doc = data.docs.find(d => d.id === id)!;
    expect(fileName(doc, 'A/B: C*?')).toBe('Invoice INV-0001 A B C .pdf'.replace(' .pdf', '.pdf'));
    expect(fileName(doc, '')).toBe('Invoice INV-0001.pdf');
    expect(fileName(doc, 'x'.repeat(300)).length).toBeLessThanOrEqual(84);
  });

  it('spreadsheet cells that look like formulas are defused, amounts stay numbers', () => {
    expect(cell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(cell('@SUM(A1)')).toBe(`"'@SUM(A1)"`);
    expect(cell('-20.00')).toBe('-20.00');
    expect(cell('-x')).toBe(`"'-x"`);
    expect(cell('a,b')).toBe('"a,b"');
    expect(cell('two\nlines')).toBe('"two\nlines"');
    const { data, id } = withInvoice();
    const c = ops.newClient(data, { name: '=cmd|calc' });
    const out = csv(ops.setClient(c.data, id, c.id));
    expect(out).toContain(`"'=cmd|calc"`);
  });
});

describe('review round 1', () => {
  it('re-sending last month\u2019s invoice is free and takes no slot this month', () => {
    const oct = new Date(2026, 9, 20);
    const nov = new Date(2026, 10, 2);
    let sent = sends.countSend([], oct, 'INV-0001');
    for (const n of ['INV-0002', 'INV-0003', 'INV-0004']) sent = sends.countSend(sent, nov, n);
    expect(sends.canSend(sent, false, nov, 'INV-0001')).toBe(true);
    expect(sends.countSend(sent, nov, 'INV-0001')).toHaveLength(4);
    expect(sends.canSend(sent, false, nov, 'INV-0005')).toBe(false);
  });

  it('yen and dinar amounts show what is stored', () => {
    expect(m.format(50, 'JPY', 'en-US')).toBe('¥0.50');
    expect(m.format(100, 'JPY', 'en-US')).toBe('¥1');
    expect(m.format(124, 'KWD', 'en-US')).toMatch(/1\.24$/);
    expect(m.format(1234, 'USD', 'en-US')).toBe('$12.34');
  });
});

describe('rule 41k: a restore applies the editor date rules', () => {
  const good = () => JSON.parse(exportBackup(withInvoice().data, null));
  it('refuses an invoice due before it was issued, which the editor never allows (and launch would then call damage)', () => {
    const early = good();
    early.docs[0].dueDay = early.docs[0].issueDay - 1;
    expect(() => readBackup(JSON.stringify(early))).toThrow(/out of range/);
  });
  it('still takes one due on the day it was issued', () => {
    const same = good();
    same.docs[0].dueDay = same.docs[0].issueDay;
    expect(() => readBackup(JSON.stringify(same))).not.toThrow();
  });
});
