/// <reference types="jest" />
// Blind-spot passes B7 (other countries' phones) and B12 (outside oracle) from PLAYBOOK-blindspots.md.
import { csv } from '../backup';
import * as m from '../money';
import { dayOf, docTotals, emptyBusiness, type Data } from '../model';
import * as ops from '../ops';
import { pdfHtml } from '../pdf';

const today = dayOf(new Date(2026, 10, 16));

function invoice(currency: string, lines: { qtyMilli: number; unitCents: number }[], taxBp: number, discountBp = 0) {
  let data: Data = { business: { ...emptyBusiness(currency), name: 'Acme', defaultTaxRate: taxBp * 10 }, clients: [], docs: [], items: [] };
  const r = ops.newDoc(data, 'INV', today, 1);
  data = ops.editDoc(r.data, r.id, { discountRate: discountBp * 10 }, 1);
  data = ops.removeItem(data, data.items[0]!.id);
  for (const l of lines) data = ops.addItem(data, r.id, { description: 'Work', ...l }).data;
  return { data, doc: data.docs.find(d => d.id === r.id)! };
}

describe('B7/B12: currencies without decimals are billed in whole units', () => {
  // Japan, qualified invoice system (NTA, Consumption Tax Q&A on the Qualified Invoice System, Q&A 56; NTA English
  // guide general_02): consumption tax is worked out on the invoice total for each rate and any fraction of a yen is
  // rounded once per invoice per rate (up, down or to nearest, the issuer's choice, applied consistently). A yen has
  // no smaller coin, so no yen figure on an invoice may carry sen.
  it('JPY: 10% of ¥1,005 is ¥101 (one rounding to the nearest yen), total ¥1,106', () => {
    const t = m.totals([{ qtyMilli: 1000, unitCents: 100_500 }], 0, 10_000, 'JPY');
    expect(t.tax).toBe(10_100n);
    expect(t.total).toBe(110_600n);
    expect(m.format(t.total, 'JPY', 'ja-JP')).toBe('￥1,106');
    expect(m.format(t.tax, 'JPY', 'en-US')).toBe('¥101');
  });

  it('JPY: every figure on the invoice is whole yen, even with fractional unit prices, discounts and quantities', () => {
    for (let k = 0; k < 400; k++) {
      const lines = [
        { qtyMilli: 1 + ((k * 7919) % 50_000), unitCents: 1 + ((k * 104_729) % 900_000) },
        { qtyMilli: 1000 + k, unitCents: 50 + k },
      ];
      for (const code of ['JPY', 'KRW', 'VND', 'CLP', 'ISK']) {
        const t = m.totals(lines, ((k * 37) % 10_000) * 10, ((k * 53) % 3000) * 10, code);
        for (const v of [t.subtotal, t.discount, t.tax, t.total]) expect(v % 100n).toBe(0n);
        const sum = lines.reduce((s, l) => s + m.lineTotal(l.qtyMilli, l.unitCents, code), 0n);
        expect(sum).toBe(t.subtotal);
        expect(t.total).toBe(t.subtotal - t.discount + t.tax);
      }
    }
  });

  it('KRW: 10% VAT on ₩12,345 is ₩1,235 (half up), never ₩1,234.50', () => {
    const t = m.totals([{ qtyMilli: 1000, unitCents: 1_234_500 }], 0, 10_000, 'KRW');
    expect(t.tax).toBe(123_500n);
    expect(m.format(t.total, 'KRW', 'en-US')).toBe('₩13,580');
  });

  it('the PDF, the list total and the spreadsheet all show whole yen', () => {
    // ¥0.50 x 3 and 8% tax: line ¥2 (1.5 rounded), tax 8% of ¥2 = ¥0.16 -> ¥0
    const { data, doc } = invoice('JPY', [{ qtyMilli: 3000, unitCents: 50 }, { qtyMilli: 1000, unitCents: 99_950 }], 800);
    const t = docTotals(doc, data.items);
    expect(t.subtotal).toBe(100_200n); // ¥2 + ¥1,000 (999.5 rounded)
    expect(t.tax).toBe(8_000n); // 8% of ¥1,002 = ¥80.16 -> ¥80
    const html = pdfHtml(data, doc.id, null, 'en-US');
    expect(html).toContain('¥1,082');
    expect(html).toContain('¥1,000</td>'); // the line amount
    const amounts = [...html.matchAll(/¥[\d,]+(\.\d+)?/g)].map(x => x[0]);
    // only the unit prices (¥0.50, ¥999.50) have sen; every line amount and total is whole
    expect(amounts.filter(a => a.includes('.'))).toEqual(['¥0.50', '¥999.50']);
    const row = csv(data).split('\r\n')[1]!.split(',');
    expect(row.slice(-4)).toEqual(['1002.00', '0.00', '80.00', '1082.00']);
  });

  it('two-decimal currencies are unchanged (referee: the 1.0.1 sums, kept here)', () => {
    const mulDiv = (a: bigint, b: bigint, d: bigint) => {
      const n = a * b;
      const q = n / d;
      const r = n % d;
      return (r < 0n ? -r : r) * 2n >= d ? (n < 0n ? q - 1n : q + 1n) : q;
    };
    const old = (lines: { qtyMilli: number; unitCents: number }[], dBp: number, tBp: number) => {
      let sub = 0n;
      for (const l of lines) sub += mulDiv(BigInt(l.qtyMilli), BigInt(l.unitCents), 1000n);
      const disc = mulDiv(sub, BigInt(dBp), 10000n);
      const tax = mulDiv(sub - disc, BigInt(tBp), 10000n);
      return { subtotal: sub, discount: disc, tax, total: sub - disc + tax };
    };
    for (let k = 0; k < 500; k++) {
      const lines = [
        { qtyMilli: (k * 7919) % 100_000, unitCents: ((k * 104_729) % 2_000_000) - 500_000 },
        { qtyMilli: 1 + k, unitCents: 1 + 3 * k },
      ];
      for (const code of ['USD', 'EUR', 'GBP', 'INR', undefined]) {
        expect(m.totals(lines, ((k * 37) % 10_000) * 10, ((k * 53) % 3000) * 10, code)).toEqual(old(lines, (k * 37) % 10_000, (k * 53) % 3000));
      }
    }
  });

  // Council Regulation (EC) No 1103/97, Article 5: amounts to be paid or accounted for are rounded to the nearest
  // cent; a result exactly half way is rounded up.
  it('EUR: EC Regulation 1103/97 article 5, half a cent rounds up', () => {
    const tax = (net: number, bp: number) => m.totals([{ qtyMilli: 1000, unitCents: net }], 0, bp * 10, 'EUR').tax;
    expect(tax(25, 1000)).toBe(3n); // 10% of €0.25 = 2.5 cents -> 3
    expect(tax(24, 1000)).toBe(2n); // 2.4 cents -> 2
    expect(tax(1050, 1900)).toBe(200n); // 19% of €10.50 = €1.995 -> €2.00
    expect(tax(1234, 2100)).toBe(259n); // 21% of €12.34 = €2.5914 -> €2.59
  });
});

describe('B7: numbers typed on other countries\' keyboards', () => {
  it('Indian lakh grouping is read as thousands marks', () => {
    expect(m.parseCents('1,25,000', '.')).toBe(12_500_000);
    expect(m.parseCents('1,23,45,678.50', '.')).toBe(1_234_567_850);
    expect(m.parseCents('-1,25,000', '.')).toBe(-12_500_000);
    // not lakh and not thousands: refused rather than guessed
    expect(m.parseCents('1,2,000', '.')).toBeNull();
    expect(m.parseCents('123,45,000', '.')).toBeNull();
  });

  it('Arabic-Indic and Persian digits with the Arabic decimal mark', () => {
    expect(m.parseCents('١٢٫٥٠', '.')).toBe(1250);
    expect(m.parseCents('۱۲٫۵', '.')).toBe(1250);
    expect(m.parseCents('١٬٢٥٠٫٥٠', '.')).toBe(125_050);
    expect(m.parseMilli('٢', '.')).toBe(2000);
    expect(m.parseRate('١٥', '.')).toBe(15000);
  });

  it('full-width digits from Japanese and Chinese keyboards', () => {
    expect(m.parseCents('１２．５０', '.')).toBe(1250);
    expect(m.parseCents('１，２５０', '.')).toBe(125_000);
  });

  it("Swiss grouping with the iPhone's curly apostrophe, and the minus sign", () => {
    expect(m.parseCents('1’250.50', '.')).toBe(125_050);
    expect(m.parseCents("1'250.50", '.')).toBe(125_050);
    expect(m.parseCents('−20', '.')).toBe(-2000);
  });

  it('German comma decimals still read as before', () => {
    expect(m.parseCents('12,50', ',')).toBe(1250);
    expect(m.parseCents('1.250,50', ',')).toBe(125_050);
  });
});

describe('B7: right-to-left names on the PDF', () => {
  it('a Hebrew or Arabic client name, address or line is isolated so it reads right to left', () => {
    const { data, doc } = invoice('ILS', [{ qtyMilli: 1000, unitCents: 1000 }], 0);
    let d = ops.newClient(data, { name: 'חברה בע"מ (2020)', address: 'شارع ١٢\nالرياض' });
    d = { ...d, data: ops.setClient(d.data, doc.id, d.id) };
    const html = pdfHtml(d.data, doc.id, null, 'he-IL');
    expect(html).toContain('<bdi>חברה בע&quot;מ (2020)</bdi>');
    expect(html).toContain('<bdi>شارع ١٢</bdi><br><bdi>الرياض</bdi>');
  });
});
