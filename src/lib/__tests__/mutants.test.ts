/// <reference types="jest" />
// Stryker survivors in money.ts, model.ts and sends.ts (B3): each test below fails on a mutant that used to live.
import {
  bpFromRate,
  decimalMark,
  canBillIn,
  editText,
  format,
  MAX_CENTS,
  MAX_MILLI,
  MAX_RATE,
  parseCents,
  parseMilli,
  parseRate,
  plainCents,
  plainMilli,
  plainRate,
  rateFromBp,
  stepOf,
  totals,
} from '../money';
import {
  blankLine,
  emptyBusiness,
  isoDay,
  issued,
  itemsOf,
  nextNumber,
  numberPart,
  overdue,
  shownClient,
  showDay,
  statusWord,
  title,
  type Client,
  type Doc,
  type Item,
} from '../model';
import { parseSent } from '../sends';
import { Est } from '../words';

const doc = (o: Partial<Doc> = {}): Doc => ({
  id: 1,
  kind: 'INV',
  number: 'INV-0001',
  clientId: null,
  issueDay: 20_000,
  dueDay: null,
  status: 'DRAFT',
  taxRate: 0,
  discountRate: 0,
  notes: '',
  fromEstimateId: null,
  updatedAt: 0,
  currency: 'USD',
  snapName: '',
  snapEmail: '',
  snapPhone: '',
  snapAddress: '',
  ...o,
});

describe('typed amounts: the edges', () => {
  it('a comma is a thousands mark on a phone that writes a dot for decimals', () => {
    expect(parseCents('1,250', '.')).toBe(125_000);
    expect(parseCents('1,25,000', '.')).toBe(12_500_000);
  });
  it('a dot phone and a comma phone each read the other mark when it can only mean one thing', () => {
    expect(parseCents('1.5', ',')).toBe(150);
    expect(parseCents('1.250.000', '.')).toBeNull();
    expect(parseCents('1,250,000', ',')).toBeNull();
    expect(parseCents('.55')).toBe(55);
  });
  it('Indian lakh groups: only twos then a last three, with one or two digits in front', () => {
    expect(parseCents('12,34,567', '.')).toBe(123_456_700);
    expect(parseCents('1,2,345', '.')).toBeNull();
    expect(parseCents('1,25,00', '.')).toBeNull();
    expect(parseCents('1,25,5,000', '.')).toBeNull();
  });
  it('the phone own decimal mark', () => {
    expect(decimalMark('de-DE')).toBe(',');
    expect(decimalMark('en-US')).toBe('.');
    expect(decimalMark('!!')).toBe('.');
  });
  it('trailing zeros past the field are fine, real digits are not', () => {
    expect(parseCents('3.9900')).toBe(399);
    expect(parseRate('8.87500')).toBe(8875);
  });
  it('the largest and smallest amounts are taken; one cent past either is refused', () => {
    expect(parseCents('100000000')).toBe(MAX_CENTS);
    expect(parseCents('-100000000')).toBe(-MAX_CENTS);
    expect(parseCents('100000000.01')).toBeNull();
    expect(parseCents('-100000000.01')).toBeNull();
    expect(parseMilli('100000')).toBe(MAX_MILLI);
    expect(parseMilli('100000.001')).toBeNull();
    expect(parseRate('10000')).toBe(MAX_RATE);
  });
  it('a quantity or rate of zero is allowed; a negative one is not', () => {
    expect(parseMilli('0')).toBe(0);
    expect(parseRate('0')).toBe(0);
    expect(parseMilli('-1')).toBeNull();
    expect(parseRate('-1')).toBeNull();
  });
  it('the box gets back the phone own mark, and only a comma phone swaps it', () => {
    expect(editText('1.5', '.')).toBe('1.5');
    expect(editText('1.5', ',')).toBe('1,5');
  });
});

describe('numbers written out', () => {
  it('a refund of a few cents keeps its minus and its leading zero', () => {
    expect(plainCents(-5)).toBe('-0.05');
    expect(plainCents(-2000)).toBe('-20.00');
  });
  it('only the zeros at the end are dropped', () => {
    expect(plainMilli(10_500)).toBe('10.5');
    expect(plainRate(10_000)).toBe('10');
    expect(plainRate(100_500)).toBe('100.5');
  });
  it('old two-decimal rates: in range read as thousandths, anything else is refused', () => {
    expect(rateFromBp(0)).toBe(0);
    expect(rateFromBp(1_000_000)).toBe(MAX_RATE);
    expect(rateFromBp(1_000_001)).toBe(-1);
    expect(rateFromBp(-1)).toBe(-1);
    expect(rateFromBp(1.5)).toBe(-1);
    expect(rateFromBp(Number.NaN)).toBe(-1);
    expect(bpFromRate(8875)).toBe(888);
  });
});

describe('showing money', () => {
  it('whole yen show no decimals; a dinar amount shows two, not three', () => {
    expect(format(100, 'JPY', 'en')).toBe('¥1');
    expect(format(150, 'JPY', 'en')).toBe('¥1.50');
    expect(format(124, 'KWD', 'en').replace(/\s/g, ' ')).toBe('KWD 1.24');
  });
  it('amounts past what a plain number holds still show every cent', () => {
    const c = 2n ** 60n + 1n;
    expect(format(c, 'USD', 'en')).toBe('$11,529,215,046,068,469.77');
    expect(format(-c, 'USD', 'en')).toBe('-$11,529,215,046,068,469.77');
  });
});

describe('sums in the smallest coin', () => {
  it('a three-decimal currency is still summed to the cent', () => {
    expect(stepOf('KWD')).toBe(1n);
    expect(stepOf('JPY')).toBe(100n);
  });
  it('a yen discount is a whole number of yen and the right size', () => {
    const t = totals([{ qtyMilli: 1000, unitCents: 100_000 }], 10_000, 0, 'JPY');
    expect(t.discount).toBe(10_000n);
    expect(t.total).toBe(90_000n);
  });
});

describe('currencies on an engine with less data', () => {
  const real = Intl.NumberFormat;
  const realList = (Intl as { supportedValuesOf?: unknown }).supportedValuesOf;
  afterEach(() => {
    (Intl as { NumberFormat: unknown }).NumberFormat = real;
    (Intl as { supportedValuesOf?: unknown }).supportedValuesOf = realList;
  });
  const fresh = () => {
    let m!: typeof import('../money');
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- a fresh copy, so its cache starts empty
      m = require('../money');
    });
    return m;
  };
  it('the known three-decimal currencies are never billed in, even if the phone says two places', () => {
    (Intl as { NumberFormat: unknown }).NumberFormat = function () {
      return { resolvedOptions: () => ({ maximumFractionDigits: 2 }) };
    };
    const m = fresh();
    for (const c of ['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND', 'CLF', 'UYW']) expect([c, m.minorUnits(c)]).toEqual([c, 3]);
    expect(m.minorUnits('USD')).toBe(2);
  });
  it('a phone that does not say how many places gets two', () => {
    (Intl as { NumberFormat: unknown }).NumberFormat = function () {
      return { resolvedOptions: () => ({}) };
    };
    const m = fresh();
    expect(m.minorUnits('USD')).toBe(2);
    expect(m.minorUnits('KWD')).toBe(3);
  });
  it('without the list of currencies the phone checks the code by formatting it', () => {
    (Intl as { supportedValuesOf?: unknown }).supportedValuesOf = undefined;
    const m = fresh();
    expect(m.isCurrency('USD')).toBe(true);
    expect(m.canBillIn('EUR')).toBe(true);
    expect(m.isCurrency('usd')).toBe(false);
  });
  it('with the list, only codes on it count', () => {
    expect(canBillIn('USD')).toBe(true);
    expect(canBillIn('KWD')).toBe(false);
  });
});

describe('the document model', () => {
  it('a new business starts empty, in dollars unless told otherwise', () => {
    expect(emptyBusiness()).toEqual({
      name: '',
      address: '',
      email: '',
      phone: '',
      taxId: '',
      currency: 'USD',
      defaultTaxRate: 0,
      paymentNotes: '',
      lastInvoiceNo: 0,
      lastEstimateNo: 0,
      logo: null,
    });
  });
  it('a date the phone cannot name in that language falls back to the plain date', () => {
    expect(showDay(20_000, '!!')).toBe(isoDay(20_000));
  });
  it('a number counts only with the right prefix and digits only after it', () => {
    expect(numberPart('INV-0042', 'INV-')).toBe(42);
    expect(numberPart('EST-0042', 'INV-')).toBeNull();
    expect(numberPart('INV-42a', 'INV-')).toBeNull();
    expect(numberPart('INV-a42', 'INV-')).toBeNull();
    expect(numberPart('INV-', 'INV-')).toBeNull();
  });
  it('the next number skips the other kind, odd labels and lower numbers', () => {
    expect(nextNumber('INV', [doc({ kind: 'EST', number: 'INV-0050' })], 0)).toBe(1);
    expect(nextNumber('INV', [doc({ number: 'Job 7' })], 5)).toBe(6);
    expect(nextNumber('INV', [doc({ number: 'INV-0003' })], 10)).toBe(11);
    expect(nextNumber('INV', [doc({ number: 'INV-0012' })], 10)).toBe(13);
  });
  it('titles', () => {
    expect(title('INV')).toBe('Invoice');
    expect(title('EST')).toBe(Est);
    expect(Est).not.toBe('');
  });
  it('lines come in their set order, ties by when they were added', () => {
    const it = (id: number, docId: number, position: number): Item => ({ id, docId, position, description: '', qtyMilli: 1000, unitCents: 0 });
    const got = itemsOf([it(5, 1, 2), it(3, 1, 0), it(9, 2, 0), it(4, 1, 2), it(1, 1, 1)], 1).map(i => i.id);
    expect(got).toEqual([3, 1, 4, 5]);
  });
  it('a line of only spaces and no price is blank; one with words is not', () => {
    expect(blankLine({ description: '   ', unitCents: 0 })).toBe(true);
    expect(blankLine({ description: 'Labour', unitCents: 0 })).toBe(false);
    expect(blankLine({ description: '', unitCents: 1 })).toBe(false);
  });
  it('the client shown: live on a draft, the saved copy once sent, blank copies ignored', () => {
    const live: Client = { id: 1, name: 'Live Ltd', email: '', phone: '', address: '' };
    expect(shownClient(doc({ clientId: 1, snapName: 'Old Ltd' }), [live])?.name).toBe('Live Ltd');
    expect(shownClient(doc({ clientId: 1, status: 'SENT', snapName: 'Old Ltd' }), [live])?.name).toBe('Old Ltd');
    expect(shownClient(doc({ clientId: 2 }), [live, { ...live, id: 2, name: 'Second' }])?.name).toBe('Second');
    for (const f of ['snapName', 'snapEmail', 'snapPhone', 'snapAddress'] as const) {
      expect([f, shownClient(doc({ clientId: 1, status: 'SENT', [f]: '  ' }), [live])?.name]).toEqual([f, 'Live Ltd']);
    }
  });
  it('issued means anything past draft', () => {
    expect(issued(doc())).toBe(false);
    expect(issued(doc({ status: 'SENT' }))).toBe(true);
    expect(issued(doc({ status: 'PAID' }))).toBe(true);
  });
  it('status words', () => {
    expect(['DRAFT', 'SENT', 'PAID', 'CONVERTED'].map(s => statusWord(doc({ status: s as Doc['status'] })))).toEqual([
      'Draft',
      'Sent',
      'Paid',
      'Turned into invoice',
    ]);
  });
  it('overdue: only a sent invoice past its due day', () => {
    expect(overdue(doc({ status: 'SENT', dueDay: 9 }), 10)).toBe(true);
    expect(overdue(doc({ status: 'SENT', dueDay: 10 }), 10)).toBe(false);
    expect(overdue(doc({ status: 'SENT', dueDay: null }), 10)).toBe(false);
    expect(overdue(doc({ status: 'PAID', dueDay: 9 }), 10)).toBe(false);
    expect(overdue(doc({ kind: 'EST', status: 'SENT', dueDay: 9 }), 10)).toBe(false);
  });
});

describe('the free-send list as saved', () => {
  it('reads only month-stamped entries; anything else is an empty list', () => {
    expect(parseSent('["2026-11:INV-0001", "junk", 3, "x2026-11:INV-2"]')).toEqual(['2026-11:INV-0001']);
    expect(parseSent('')).toEqual([]);
    expect(parseSent('{"a":1}')).toEqual([]);
    expect(parseSent('not json')).toEqual([]);
    expect(parseSent('[["2026-11:INV-0001"]]')).toEqual([]);
  });
});
