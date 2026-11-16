/// <reference types="jest" />
// APP-CHECKLIST rules 40o-40u, one block each. 40q (saved only once written) and 40v (accessibility state) are also
// walked in the web preview by tools/pb-personas.js ("full-disk", "damaged-file", "a11y-state").
import { csv, CUT_OFF, EMPTY, exportBackup, NEWER, NOT_BACKUP, readBackup } from '../backup';
import { totals } from '../money';
import { dayOf, emptyBusiness, isoDay, shownClient, type Data } from '../model';
import * as ops from '../ops';
import * as sends from '../sends';

const today = dayOf(new Date(2026, 10, 6));

function fresh(): Data {
  return { business: { ...emptyBusiness('USD'), name: 'Acme' }, clients: [], docs: [], items: [] };
}

function invoice(description = 'Tiling', unitCents = 5000) {
  const r = ops.newDoc(fresh(), 'INV', today, 1);
  return { id: r.id, data: ops.editItem(r.data, r.data.items[0]!.id, { description, unitCents }) };
}

describe('40o: spreadsheet cells cannot run as formulas', () => {
  it('every risky first character is defused in the file text, amounts stay numbers', () => {
    for (const bad of ['=1+1', '+1+1', '-1+1', '@SUM(A1)', '\t=1+1', '\r=1+1']) {
      const { data, id } = invoice();
      const c = ops.newClient(data, { name: bad });
      const text = csv(ops.setClient(c.data, id, c.id));
      const row = text.split('\r\n')[1]!;
      expect(row).toContain(`"'${bad}"`);
      expect(row.endsWith(',50.00,0.00,0.00,50.00')).toBe(true);
    }
  });
});

describe('40p: a backup is checked whole before anything changes', () => {
  const data = (() => {
    const { data, id } = invoice();
    const c = ops.newClient(data, { name: 'Dana' });
    return ops.setClient(c.data, id, c.id);
  })();
  const good = exportBackup(data, null, 1, ['2026-11:INV-0001']);

  it('an empty file says it is empty', () => {
    expect(() => readBackup('')).toThrow(EMPTY);
    expect(() => readBackup('  \n')).toThrow(EMPTY);
  });

  it('a backup cut off at any point is refused as cut off, never read in part', () => {
    for (let n = 20; n < good.length; n += 7) expect(() => readBackup(good.slice(0, n))).toThrow(CUT_OFF);
  });

  it('a newer version and a foreign file are refused with their own message', () => {
    expect(() => readBackup(good.replace('"version":1', '"version":2'))).toThrow(NEWER);
    expect(() => readBackup('{"name":"something else"}')).toThrow(NOT_BACKUP);
  });

  it('a damaged list of counted invoices refuses the file rather than dropping entries in silence', () => {
    const o = JSON.parse(good);
    expect(readBackup(good).sent).toEqual(['2026-11:INV-0001']);
    expect(() => readBackup(JSON.stringify({ ...o, sent: ['2026-11:INV-0001', 42] }))).toThrow(/damaged/);
    expect(() => readBackup(JSON.stringify({ ...o, sent: 'x' }))).toThrow(/damaged/);
    const { sent: _, ...old } = o;
    expect(readBackup(JSON.stringify(old)).sent).toEqual([]);
  });
});

describe('40r: deleting a client never drops them from documents or the spreadsheet', () => {
  it('a draft and a sent invoice both keep the client name, in the list and the CSV', () => {
    const { data, id } = invoice();
    const c = ops.newClient(data, { name: 'Dana Whitfield', email: 'dana@example.com' });
    let d = ops.setClient(c.data, id, c.id);
    const sent = ops.duplicate(d, id, today, 2)!;
    d = ops.setStatus(sent.data, sent.id, 'SENT');
    const out = ops.deleteClient(d, c.id);
    expect(out.clients).toHaveLength(0);
    for (const doc of out.docs) {
      expect(doc.clientId).toBeNull();
      expect(shownClient(doc, out.clients)?.name).toBe('Dana Whitfield');
    }
    const rows = csv(out).split('\r\n').filter(r => r.startsWith('Invoice'));
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r).toContain('Dana Whitfield');
    // The totals are untouched.
    expect(csv(out).replace(/Dana Whitfield/g, '')).toBe(csv(d).replace(/Dana Whitfield/g, ''));
  });

  it('choosing "no client" on such a draft clears the kept name', () => {
    const { data, id } = invoice();
    const c = ops.newClient(data, { name: 'Dana' });
    const out = ops.setClient(ops.deleteClient(ops.setClient(c.data, id, c.id), c.id), id, null);
    expect(shownClient(out.docs[0]!, out.clients)).toBeNull();
  });
});

describe('40s: dates picked by default, on the day before, of and after every boundary', () => {
  // Local calendar dates; each is tried a minute after midnight and a minute before the next one.
  const turns: [number, number, number][] = [
    [2026, 10, 30], // 30 Nov -> 1 Dec (month)
    [2026, 11, 31], // 31 Dec -> 1 Jan (year)
    [2028, 1, 28], // 28 Feb -> 29 Feb (leap year)
    [2027, 1, 28], // 28 Feb -> 1 Mar (common year)
    [2026, 2, 7], // US clocks go forward on 8 Mar 2026
    [2026, 9, 24], // EU clocks go back on 25 Oct 2026
  ];
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  it.each(turns)('around %i-%i-%i', (y, mo, da) => {
    for (const off of [-1, 0, 1, 2]) {
      for (const [h, mi] of [[0, 1], [23, 59]]) {
        const now = new Date(y, mo, da + off, h, mi);
        const day = dayOf(now);
        expect(isoDay(day)).toBe(iso(now));
        const inv = ops.newDoc(fresh(), 'INV', day, now.getTime());
        const doc = inv.data.docs[0]!;
        expect(isoDay(doc.issueDay)).toBe(iso(now));
        expect(isoDay(doc.dueDay!)).toBe(iso(new Date(y, mo, da + off + 14)));
        const est = ops.newDoc(fresh(), 'EST', day, now.getTime()).data.docs[0]!;
        expect(isoDay(est.dueDay!)).toBe(iso(new Date(y, mo, da + off + 30)));
        expect(sends.monthOf(now)).toBe(iso(now).slice(0, 7));
      }
    }
  });

  it('free sends: the 3 counted on the last day of a month are still used that day, and the 1st refills', () => {
    let sent: string[] = [];
    const last = new Date(2026, 10, 30, 23, 59);
    for (const n of ['INV-0001', 'INV-0002', 'INV-0003']) sent = sends.countSend(sent, last, n);
    expect(sends.canSend(sent, false, new Date(2026, 10, 30, 0, 1), 'INV-0004')).toBe(false);
    expect(sends.canSend(sent, false, new Date(2026, 11, 1, 0, 0), 'INV-0004')).toBe(true);
    expect(sends.left(sent, new Date(2026, 11, 2, 12))).toBe(3);
  });
});

describe('40t: tax rounding follows the official rules', () => {
  const tax = (cents: number, bp: number) => totals([{ qtyMilli: 1000, unitCents: cents }], 0, bp * 10).tax;

  // Streamlined Sales and Use Tax Agreement, Section 324 (Rounding Rule): carry the tax to the third decimal and round
  // up a cent whenever the third decimal is greater than four; sellers may compute on the item or the invoice.
  it('US sales tax: SSUTA section 324', () => {
    expect(tax(1000, 825)).toBe(83n); // $0.825 -> $0.83 (third decimal 5)
    expect(tax(1000, 824)).toBe(82n); // $0.824 -> $0.82 (third decimal 4)
    expect(tax(1004, 825)).toBe(83n); // $0.8283 -> $0.83
    expect(tax(1234, 700)).toBe(86n); // $0.8638 -> $0.86
  });

  // SSUTA Library of Definitions, "sales price": discounts allowed by the seller are not part of the price taxed.
  it('a discount comes off before tax', () => {
    const t = totals([{ qtyMilli: 1000, unitCents: 10000 }], 10_000, 8250);
    expect(t.tax).toBe(743n); // 8.25% of $90.00 = $7.425 -> $7.43
    expect(t.total).toBe(9743n);
  });

  // HMRC VAT Notice 700 (gov.uk/guidance/vat-guide-notice-700), section 17, read 2026-11-16:
  //  17.5   "You may round down the total VAT payable on all goods and services shown on a VAT invoice to a whole
  //         penny." (a concession for invoice traders)
  //  17.5.1 VAT worked out per line may go down to 0.1p, or to the nearest 1p or 0.5p ("86.76 pence would be rounded
  //         up to 87 pence"), consistently; the invoice total may then be rounded down.
  //  17.5.2 per-unit VAT (price lists): n/a, Plainbill shows no VAT per unit.
  //  17.6   retailers may round each calculation up or down.
  // Plainbill works VAT once on the whole (discounted) invoice and rounds to the nearest penny, half up. That is the
  // 17.5.1 rounding applied at invoice level: never more than 0.5p from the exact VAT, and either the 17.5 rounded-down
  // figure or exactly 1p above it (never below what HMRC allows, never 1p over the exact amount). The 17.5 concession
  // itself (always round down) is NOT what Plainbill does: see the open note in research/BLINDSPOT-PLAINBILL.md.
  it('UK VAT: HMRC Notice 700 section 17, nearest penny on the invoice', () => {
    expect(tax(1999, 2000)).toBe(400n); // 20% of £19.99 = 399.8p: 17.5 allows 399p; Plainbill shows £4.00
    expect(tax(1234, 2000)).toBe(247n); // 246.8p -> 247p (17.5 would allow 246p)
    expect(tax(1232, 500)).toBe(62n); // 5% of £12.32 = 61.6p -> 62p
    expect(tax(1221, 2000)).toBe(244n); // 244.2p -> 244p, the same as 17.5's round-down
    expect(tax(1000, 2000)).toBe(200n); // exact: no rounding at all
    expect(totals([{ qtyMilli: 1000, unitCents: 1000 }], 0, 8676).tax).toBe(87n); // 17.5.1's own example: 86.76p -> 87p
    expect(totals([{ qtyMilli: 1000, unitCents: 1000 }], 0, 8650).tax).toBe(87n); // exactly half a penny goes up
    for (let c = 1; c < 30000; c += 7) {
      for (const bp of [2000, 500]) {
        const exactTenths = c * bp; // VAT in 1/10000 of a penny
        const down = BigInt(Math.floor(exactTenths / 10000)); // 17.5's rounded-down VAT
        const got = tax(c, bp);
        expect(got === down || got === down + 1n).toBe(true);
        expect(Math.abs(Number(got) * 10000 - exactTenths)).toBeLessThanOrEqual(5000);
      }
    }
  });

  // Notice 700 section 17.5: the VAT is on what the customer pays, so a discount comes off before VAT, and the VAT is
  // worked once on the invoice, not per line and then summed (two lines of 0.4p VAT give 1p, not 0p).
  it('UK VAT: worked once on the discounted invoice total', () => {
    const t = totals([{ qtyMilli: 1000, unitCents: 2 }, { qtyMilli: 1000, unitCents: 2 }], 0, 20000);
    expect(t.tax).toBe(1n); // 20% of 4p = 0.8p -> 1p; per line it would be 0p + 0p
    const d = totals([{ qtyMilli: 3000, unitCents: 1999 }], 10_000, 20000); // 3 x £19.99, 10% off, 20% VAT
    expect(d.subtotal).toBe(5997n);
    expect(d.discount).toBe(600n); // 599.7p -> 600p
    expect(d.tax).toBe(1079n); // 20% of £53.97 = 1079.4p -> 1079p
    expect(d.total).toBe(6476n);
  });
});

describe('40u: dates a document cannot have are refused', () => {
  it('a due date before the document date is refused', () => {
    const { data, id } = invoice();
    const out = ops.setDueDay(data, id, today - 1);
    expect(out.docs[0]!.dueDay).toBe(today + 14);
    expect(ops.setDueDay(data, id, today).docs[0]!.dueDay).toBe(today);
  });

  it('moving the document date past its due date moves the due date with it, same days to pay', () => {
    const { data, id } = invoice();
    const out = ops.setIssueDay(data, id, today + 20);
    expect(out.docs[0]!.issueDay).toBe(today + 20);
    expect(out.docs[0]!.dueDay).toBe(today + 34);
    const earlier = ops.setIssueDay(data, id, today - 3);
    expect(earlier.docs[0]!.dueDay).toBe(today + 14);
  });
});
