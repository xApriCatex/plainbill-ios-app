// All money is whole cents; quantities are thousandths (1 = 1000); rates are thousandths of a percent (8.875% = 8875), as on Android.
// Sums are done in BigInt so no total can lose a cent, whatever the number of lines. Ported from Android Money.kt.

/** Largest price 100,000,000.00 and quantity 100,000, as on Android. */
export const MAX_CENTS = 10_000_000_000;
export const MAX_MILLI = 100_000_000;
/** 100% as a rate (the most a discount can be) and the largest rate accepted (10,000%), as on Android. */
export const FULL_RATE = 100_000;
export const MAX_RATE = 10_000_000;

/** The phone's decimal mark: "." or ",". */
export function decimalMark(locale?: string): string {
  try {
    const p = new Intl.NumberFormat(locale).formatToParts(1.5).find(x => x.type === 'decimal');
    return p?.value === ',' ? ',' : '.';
  } catch {
    return '.';
  }
}

/** Groups after the first are exactly three digits ("1,250", "12,500,000"), or Indian lakh groups ("1,25,000",
 *  "12,34,56,789": twos, then a last three): the mark is a thousands mark. */
function grouped(t: string, mark: string) {
  const g = t.split(mark);
  if (g.length < 2) return false;
  // The first group is one to three digits: "12,3" or ",250" is a slip, not a thousands mark.
  if (!/^[-+]?\d{1,3}$/.test(g[0])) return false;
  if (g.slice(1).every(x => /^\d{3}$/.test(x))) return true;
  return g.length > 2 && g[g.length - 1].length === 3 && g.slice(1, -1).every(x => x.length === 2) && g[0].replace(/^[-+]/, '').length <= 2;
}

const DIGIT = /^\p{Nd}$/u;

/** The plain digit for any Unicode decimal digit (Devanagari, Bengali, Thai, Arabic-Indic, ...). Unicode keeps each
 *  script's digits as a run of ten from zero, and touching runs are whole runs of ten, so the place in the run
 *  counted from the run's start, modulo 10, is the digit's value. */
function digitValue(d: string): string {
  if (d >= '0' && d <= '9') return d;
  const cp = d.codePointAt(0)!;
  let start = cp;
  while (start > 0 && DIGIT.test(String.fromCodePoint(start - 1))) start--;
  return String((cp - start) % 10);
}

/** Digits and marks from other keyboards made plain: every script's decimal digits, the Arabic decimal and
 *  thousands marks, full-width digits (Japanese and Chinese keyboards), the minus sign, and the curly apostrophe
 *  iPhones put in for ' (Swiss "1'250.50"). */
function westernDigits(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/\p{Nd}/gu, digitValue)
    .replace(/\u066B/g, '.')
    .replace(/[\u066C\u2019\u02BC]/g, "'")
    .replace(/\u2212/g, '-');
}

function count(t: string, ch: string) {
  return t.split(ch).length - 1;
}

/** Turns what the person typed into a plain "-123.45" string, or null when it cannot be read. */
export function plainDecimal(text: string, mark = decimalMark()): string | null {
  // Spaces and apostrophes only ever group thousands ("1 250,50", Swiss "1'250.50"): they become one mark, checked
  // like any other below, never just dropped ("12'3.45" is a slip, not 123.45).
  const t = westernDigits(text)
    .trim()
    .replace(/^([-+])\s+/, '$1')
    .replace(/[\s  ']/g, "'");
  if (!t) return null;
  // Nothing but digits, the two marks and a grouping space or apostrophe: "1-234.50", "1/234" and "1e003" are slips,
  // never read as a thousands mark or an exponent.
  if (!/^[-+]?[\d.,']+$/.test(t)) return null;
  const dots = count(t, '.');
  const commas = count(t, ',');
  // Which mark is the decimal one (null for a whole number); the whole part is then checked for proper grouping.
  let dec: string | null;
  if (dots > 0 && commas > 0) {
    // both marks: the last one is the decimal mark ("1,250.50", "1.250,50")
    dec = t.lastIndexOf('.') > t.lastIndexOf(',') ? '.' : ',';
  } else if (commas > 0) {
    if (mark === ',' && commas === 1) dec = ',';
    else if (mark !== ',' && grouped(t, ',')) dec = null;
    else if (commas === 1) dec = ',';
    else return null;
  } else if (dots > 0) {
    if (mark === '.' && dots === 1) dec = '.';
    else if (mark !== '.' && grouped(t, '.')) dec = null;
    else if (dots === 1) dec = '.';
    else return null;
  } else dec = null;
  const at = dec ? t.lastIndexOf(dec) : -1;
  const whole = at < 0 ? t : t.slice(0, at);
  const frac = at < 0 ? '' : t.slice(at + 1);
  // The whole part holds at most one kind of thousands mark, in proper groups. Anything else is refused, so the field
  // says "Not an amount" instead of charging a number the person did not mean ("12,3.45" is not 123.45).
  const marks = [...new Set(whole.replace(/^[-+]/, '').replace(/\d/g, ''))];
  if (marks.length > 1 || (marks.length === 1 && !grouped(whole, marks[0]))) return null;
  const plain = (marks.length ? whole.split(marks[0]).join('') : whole) + (dec ? `.${frac}` : '');
  return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(plain) ? plain : null;
}

/** "12.34" at 2 places -> 1234. More decimals than the field holds are refused, never rounded away (as on Android):
 *  "3.999" is not $4.00, and "8.875" is not 8.88%. */
function scaled(text: string, places: number, limit: number, mark?: string): number | null {
  const p = plainDecimal(text, mark);
  if (p == null) return null;
  const neg = p.startsWith('-');
  const body = p.replace(/^[-+]/, '');
  const [whole, frac = ''] = body.split('.');
  if (frac.replace(/0+$/, '').length > places) return null;
  let n = BigInt((whole || '0') + frac.padEnd(places, '0').slice(0, places));
  if (neg) n = -n;
  if (n > BigInt(limit) || n < -BigInt(limit)) return null;
  return Number(n);
}

export function parseCents(text: string, mark?: string): number | null {
  return scaled(text, 2, MAX_CENTS, mark);
}

export function parseMilli(text: string, mark?: string): number | null {
  const v = scaled(text, 3, MAX_MILLI, mark);
  return v != null && v >= 0 ? v : null;
}

export function parseRate(text: string, mark?: string): number | null {
  const v = scaled(text, 3, MAX_RATE, mark);
  return v != null && v >= 0 ? v : null;
}

function fixed(n: bigint, places: number): string {
  const neg = n < 0n;
  const s = (neg ? -n : n).toString().padStart(places + 1, '0');
  const out = places ? `${s.slice(0, -places)}.${s.slice(-places)}` : s;
  return neg ? `-${out}` : out;
}

function strip(s: string): string {
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

/** "-20.00": for the spreadsheet. */
export function plainCents(cents: number | bigint): string {
  return fixed(BigInt(cents), 2);
}

/** "1.5" for 1500. */
export function plainMilli(milli: number): string {
  return strip(fixed(BigInt(milli), 3));
}

/** "8.875" for 8875, "8.25" for 8250. */
export function plainRate(rate: number): string {
  return strip(fixed(BigInt(rate), 3));
}

/** A rate from the two-decimal basis points that 1.0.1 saved and older backups carry; -1 if out of range. */
export function rateFromBp(bp: number): number {
  return Number.isSafeInteger(bp) && bp >= 0 && bp <= MAX_RATE / 10 ? bp * 10 : -1;
}

/** The two-decimal basis points older apps read, rounded half up as Android writes them (8.875% -> 888). */
export function bpFromRate(rate: number): number {
  return Math.floor((rate + 5) / 10);
}

/** What goes back into an input box: the plain number with the phone's own decimal mark. */
export function editText(plain: string, mark = decimalMark()): string {
  return mark === ',' ? plain.replace('.', ',') : plain;
}

export function format(cents: number | bigint, currency: string, locale?: string): string {
  const c = BigInt(cents);
  try {
    let f = new Intl.NumberFormat(locale, { style: 'currency', currency });
    // Amounts are kept to the cent. A currency with other places (yen 0, dinar 3) shows exactly two whenever the
    // value has cents, so ¥0.50 + ¥0.50 never reads as ¥1 + ¥1 = ¥1, and 1.24 dinar never reads as 1.240.
    const places = f.resolvedOptions().maximumFractionDigits ?? 2;
    if (places > 2 || (places < 2 && c % 100n !== 0n)) {
      f = new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    const big = c > 2n ** 50n || c < -(2n ** 50n);
    // Intl reads a decimal string exactly; a Number is exact below 2^50 cents.
    return f.format((big ? plainCents(c) : Number(c) / 100) as unknown as number);
  } catch {
    return `${currency} ${plainCents(c)}`;
  }
}

/** a * b / d, rounded half away from zero (d > 0). */
function mulDiv(a: bigint, b: bigint, d: bigint): bigint {
  const n = a * b;
  const q = n / d;
  const r = n % d;
  const absR = r < 0n ? -r : r;
  if (absR * 2n >= d) return n < 0n ? q - 1n : q + 1n;
  return q;
}

/** Cents in the currency's smallest coin: 100 for yen or won (no decimals), 1 for dollars, euros and pounds. */
export function stepOf(currency?: string): bigint {
  if (!currency) return 1n;
  const places = minorUnits(currency);
  return places >= 2 ? 1n : 10n ** BigInt(2 - places);
}

/** Quantity times price, rounded once (half away from zero) to the currency's smallest coin. */
export function lineTotal(qtyMilli: number, unitCents: number, currency?: string): bigint {
  const s = stepOf(currency);
  return mulDiv(BigInt(qtyMilli), BigInt(unitCents), 1000n * s) * s;
}

export type Totals = { subtotal: bigint; discount: bigint; tax: bigint; total: bigint };

/** Discount comes off the subtotal first; tax is charged once on what is left, rounded half up to the currency's
 *  smallest coin (cents; whole yen or won, so a yen invoice never asks for a fraction of a yen). */
export function totals(lines: { qtyMilli: number; unitCents: number }[], discountRate: number, taxRate: number, currency?: string): Totals {
  const s = stepOf(currency);
  let subtotal = 0n;
  for (const l of lines) subtotal += lineTotal(l.qtyMilli, l.unitCents, currency);
  // Never more than everything: a discount past 100% (from a damaged file) would turn an amount owed into a credit.
  const discount = mulDiv(subtotal, BigInt(Math.min(Math.max(discountRate, 0), FULL_RATE)), 100000n * s) * s;
  const net = subtotal - discount;
  const tax = mulDiv(net, BigInt(taxRate), 100000n * s) * s;
  return { subtotal, discount, tax, total: net + tax };
}

// ISO 4217 currencies with more than two decimal places. Amounts are kept to the cent, which cannot hold their third
// (or fourth) place, so they are not offered for new work. The list backs up the phone's own answer.
const OVER_TWO = ['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND', 'CLF', 'UYW'];

/** Decimal places the currency uses (ISO 4217 minor unit), as the phone reports it, never below the known list. */
export function minorUnits(code: string): number {
  const known = placesSeen.get(code);
  if (known !== undefined) return known;
  let places = 2;
  try {
    places = new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {}
  const out = OVER_TWO.includes(code) ? Math.max(places, 3) : places;
  placesSeen.set(code, out);
  return out;
}
/** Asked once per currency: totals for thousands of documents ask on every redraw. */
const placesSeen = new Map<string, number>();

/** A currency Plainbill can bill in exactly: a real one with two decimal places or fewer. */
export function canBillIn(code: string): boolean {
  return isCurrency(code) && minorUnits(code) <= 2;
}

/** Shown on a document kept in a currency with more decimals than Plainbill holds (from before, or a backup). */
export function decimalsNote(code: string): string | null {
  const n = minorUnits(code);
  return n > 2 ? `${code} uses ${n} decimal places; Plainbill keeps and shows amounts to 2.` : null;
}

/** A real currency code the phone knows. */
export function isCurrency(code: string): boolean {
  if (!/^[A-Z]{3}$/.test(code)) return false;
  // Intl formats any three letters ("UDS" too), so check the real list where the engine has one.
  const known = (Intl as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf;
  if (known) {
    try {
      return known('currency').includes(code);
    } catch {
      // fall through to the format check
    }
  }
  try {
    new Intl.NumberFormat('en', { style: 'currency', currency: code });
    return true;
  } catch {
    return false;
  }
}
