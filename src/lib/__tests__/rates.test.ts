/// <reference types="jest" />
/* eslint-disable @typescript-eslint/no-require-imports */
// Fault found on Plainbill Android, shared by the iPhone: rates were kept to two decimals, so New York City's 8.875%
// sales tax became 8.88% and $1,000 was charged $88.80 instead of $88.75. Rates are now thousandths of a percent,
// as on Android 1.1, and old files (two-decimal "...Bp" fields) still read as the same rate.
import { exportBackup, readBackup } from '../backup';
import * as m from '../money';
import { docTotals, emptyBusiness, type Data } from '../model';
import { repairData } from '../repair';

const mockFiles: Record<string, string> = {};
let mockLocale: { languageTag: string; currencyCode: string | null } = { languageTag: 'en-US', currencyCode: 'USD' };
jest.mock('expo-localization', () => ({ getLocales: () => [mockLocale] }));
jest.mock('../storage', () => ({
  readText: async (n: string) => (n in mockFiles ? mockFiles[n] : null),
  writeText: async (n: string, t: string) => {
    mockFiles[n] = t;
  },
  readSecret: async () => null,
  writeSecret: async () => true,
}));

function nycInvoice(): Data {
  return {
    business: { ...emptyBusiness('USD'), name: 'Acme', defaultTaxRate: 8875 },
    clients: [],
    docs: [{
      id: 1, kind: 'INV', number: 'INV-0001', clientId: null, issueDay: 20400, dueDay: 20414, status: 'SENT',
      taxRate: 8875, discountRate: 2500, notes: '', fromEstimateId: null, updatedAt: 1, currency: 'USD',
      snapName: 'Bob', snapEmail: '', snapPhone: '', snapAddress: '',
    }],
    items: [{ id: 2, docId: 1, position: 0, description: 'Shelving', qtyMilli: 1000, unitCents: 102_564 }],
    lastId: 2,
  };
}

describe('three-decimal tax and discount rates', () => {
  it('New York City 8.875% on $1,000 is $88.75, not $88.80', () => {
    expect(m.parseRate('8.875', '.')).toBe(8875);
    expect(m.parseRate('8,875', ',')).toBe(8875);
    expect(m.plainRate(8875)).toBe('8.875');
    expect(m.plainRate(8250)).toBe('8.25');
    expect(m.totals([{ qtyMilli: 1000, unitCents: 100_000 }], 0, 8875).tax).toBe(8875n);
    // and a 2.5% discount first: $1,025.64 - $25.64 = $1,000.00, tax $88.75
    expect(docTotals(nycInvoice().docs[0]!, nycInvoice().items)).toEqual({ subtotal: 102_564n, discount: 2564n, tax: 8875n, total: 108_875n });
  });

  it('a file saved by 1.0.1 (two-decimal rates) opens with the same rates, nothing counted as repaired', () => {
    const old = nycInvoice() as unknown as Record<string, any>;
    const { defaultTaxRate: _b, ...business } = old.business;
    const { taxRate: _t, discountRate: _d, ...doc } = old.docs[0];
    const raw = { v: 1, ...old, business: { ...business, defaultTaxBp: 825 }, docs: [{ ...doc, taxBp: 825, discountBp: 250 }] };
    const r = repairData(JSON.parse(JSON.stringify(raw)), 'USD', 20_400)!;
    expect(r.fixed).toBe(0);
    expect(r.data.business.defaultTaxRate).toBe(8250);
    expect(r.data.docs[0]).toMatchObject({ taxRate: 8250, discountRate: 2500 });
  });

  it('a file saved by 1.0.2 keeps the third decimal', () => {
    const r = repairData(JSON.parse(JSON.stringify({ v: 1, ...nycInvoice() })), 'USD', 20_400)!;
    expect(r.fixed).toBe(0);
    expect(r.data.docs[0]).toMatchObject({ taxRate: 8875, discountRate: 2500 });
  });

  it('restores an Android 1.1 backup without losing the third decimal', () => {
    // The shape Android's Backup.kt writes: the two-decimal "...Bp" fields both apps have always read, rounded half
    // up, beside the three-decimal "...Rate" fields.
    const android = `{"app":"plainbill","version":1,"madeAt":1762400000000,"business":{"name":"Acme","address":"","email":"","phone":"","currency":"USD","defaultTaxBp":888,"defaultTaxRate":8875,"paymentNotes":"","lastInvoiceNo":7,"lastEstimateNo":2,"logo":null},"clients":[],"docs":[{"id":3,"kind":"INV","number":"INV-0007","clientId":null,"issueDay":20398,"dueDay":20412,"status":"PAID","taxBp":888,"discountBp":0,"taxRate":8875,"discountRate":125,"notes":"","fromEstimateId":null,"updatedAt":1762400000000,"currency":"USD","snapName":"Bob","snapEmail":"","snapPhone":"","snapAddress":""}],"items":[{"id":9,"docId":3,"position":0,"description":"Garden","qtyMilli":1000,"unitCents":100000}]}`;
    const c = readBackup(android);
    expect(c.data.business.defaultTaxRate).toBe(8875);
    expect(c.data.docs[0]).toMatchObject({ taxRate: 8875, discountRate: 125 });
    // an Android 1.0 or iPhone 1.0.1 backup (two decimals only) reads as before
    const old = readBackup(android.replace(/"defaultTaxRate":8875,/, '').replace(/"taxRate":8875,"discountRate":125,/, ''));
    expect(old.data.docs[0]).toMatchObject({ taxRate: 8880, discountRate: 0 });
    // a three-decimal field out of range is damage, not silently clamped
    expect(() => readBackup(android.replace('"taxRate":8875', '"taxRate":-5'))).toThrow(/out of range/);
  });

  it('an iPhone backup carries both forms, so older apps still read it, and reads back exactly', () => {
    const text = exportBackup(nycInvoice(), null, 1_762_560_000_000);
    const o = JSON.parse(text);
    expect(o.business).toMatchObject({ defaultTaxBp: 888, defaultTaxRate: 8875 });
    expect(o.docs[0]).toMatchObject({ taxBp: 888, discountBp: 250, taxRate: 8875, discountRate: 2500 });
    expect(readBackup(text).data.docs[0]).toMatchObject({ taxRate: 8875, discountRate: 2500 });
  });
});

describe('typed numbers', () => {
  it('more decimals than the box holds are refused, never rounded away', () => {
    expect(m.parseCents('3.999', '.')).toBeNull(); // not $4.00
    expect(m.parseCents('3,999', ',')).toBeNull();
    expect(m.parseMilli('1.2345', '.')).toBeNull();
    expect(m.parseRate('8.8755', '.')).toBeNull();
    // trailing zeros are not extra decimals
    expect(m.parseCents('3.990', '.')).toBe(399);
    expect(m.parseRate('8.8750', '.')).toBe(8875);
  });

  it('Arabic-Indic and Persian digits and the Swiss apostrophe still parse', () => {
    expect(m.parseCents('١٢٣٫٤٥', '.')).toBe(12_345);
    expect(m.parseCents('۱۲۳٫۴۵', '.')).toBe(12_345);
    expect(m.parseCents('1’234.50', '.')).toBe(123_450);
    expect(m.parseCents("1'234.50", '.')).toBe(123_450);
    expect(m.parseRate('٨٫٨٧٥', '.')).toBe(8875);
  });
});

describe('the starting currency', () => {
  async function fresh(currencyCode: string | null) {
    jest.resetModules();
    for (const k of Object.keys(mockFiles)) delete mockFiles[k];
    mockLocale = { languageTag: 'ar-KW', currencyCode };
    const store = require('../store') as typeof import('../store');
    await store.init();
    return store.getState().data.business.currency;
  }

  it('a phone set to a three-decimal currency starts in US dollars, since the app keeps amounts to the cent', async () => {
    for (const c of ['KWD', 'BHD', 'OMR', 'JOD', 'TND']) expect(await fresh(c)).toBe('USD');
  });

  it('a phone set to a currency the app can bill in starts in it', async () => {
    expect(await fresh('JPY')).toBe('JPY');
    expect(await fresh('EUR')).toBe('EUR');
    expect(await fresh(null)).toBe('USD');
  });
});
