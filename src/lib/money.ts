// All money is whole cents; quantities are thousandths (1 = 1000); percentages are basis points (8.25% = 825).
// Sums are done in BigInt so no total can lose a cent, whatever the number of lines. Ported from Android Money.kt.

/** Largest price 100,000,000.00 and quantity 100,000, as on Android. */
export const MAX_CENTS = 10_000_000_000;
export const MAX_MILLI = 100_000_000;
export const MAX_BP = 1_000_000;

/** The phone's decimal mark: "." or ",". */
export function decimalMark(locale?: string): string {
  try {
    const p = new Intl.NumberFormat(locale).formatToParts(1.5).find(x => x.type === 'decimal');
    return p?.value === ',' ? ',' : '.';
  } catch {
    return '.';
  }
}

/** Groups after the first are exactly three digits ("1,250", "12,500,000"): the mark is a thousands mark. */
function grouped(t: string, mark: string) {
  const g = t.split(mark);
  return g.length > 1 && g.slice(1).every(x => x.length === 3);
}

function count(t: string, ch: string) {
  return t.split(ch).length - 1;
}

/** Turns what the person typed into a plain "-123.45" string, or null when it cannot be read. */
export function plainDecimal(text: string, mark = decimalMark()): string | null {
  const t = text.trim().replace(/[\s  ']/g, '');
  if (!t) return null;
  const dots = count(t, '.');
  const commas = count(t, ',');
  let plain: string;
  if (dots > 0 && commas > 0) {
    // both marks: the last one is the decimal mark ("1,250.50", "1.250,50")
    plain = t.lastIndexOf('.') > t.lastIndexOf(',') ? t.replace(/,/g, '') : t.replace(/\./g, '').replace(',', '.');
  } else if (commas > 0) {
    if (mark === ',' && commas === 1) plain = t.replace(',', '.');
    else if (mark !== ',' && grouped(t, ',')) plain = t.replace(/,/g, '');
    else if (commas === 1) plain = t.replace(',', '.');
    else return null;
  } else if (dots > 0) {
    if (mark === '.' && dots === 1) plain = t;
    else if (mark !== '.' && grouped(t, '.')) plain = t.replace(/\./g, '');
    else if (dots === 1) plain = t;
    else return null;
  } else plain = t;
  return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(plain) ? plain : null;
}

/** "12.345" at 2 places -> 1235 (half away from zero, like Java's HALF_UP). */
function scaled(text: string, places: number, limit: number, mark?: string): number | null {
  const p = plainDecimal(text, mark);
  if (p == null) return null;
  const neg = p.startsWith('-');
  const body = p.replace(/^[-+]/, '');
  const [whole, frac = ''] = body.split('.');
  const digits = (whole || '0') + frac.padEnd(places + 1, '0').slice(0, places + 1);
  let n = BigInt(digits);
  n = (n + 5n) / 10n; // round the extra digit half up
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

export function parseBp(text: string, mark?: string): number | null {
  const v = scaled(text, 2, MAX_BP, mark);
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

/** "8.25" for 825. */
export function plainBp(bp: number): string {
  return strip(fixed(BigInt(bp), 2));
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

export function lineTotal(qtyMilli: number, unitCents: number): bigint {
  return mulDiv(BigInt(qtyMilli), BigInt(unitCents), 1000n);
}

export type Totals = { subtotal: bigint; discount: bigint; tax: bigint; total: bigint };

/** Discount comes off the subtotal first; tax is charged on what is left. */
export function totals(lines: { qtyMilli: number; unitCents: number }[], discountBp: number, taxBp: number): Totals {
  let subtotal = 0n;
  for (const l of lines) subtotal += lineTotal(l.qtyMilli, l.unitCents);
  const discount = mulDiv(subtotal, BigInt(discountBp), 10000n);
  const net = subtotal - discount;
  const tax = mulDiv(net, BigInt(taxBp), 10000n);
  return { subtotal, discount, tax, total: net + tax };
}

// ISO 4217 currencies with more than two decimal places. Amounts are kept to the cent, which cannot hold their third
// (or fourth) place, so they are not offered for new work. The list backs up the phone's own answer.
const OVER_TWO = ['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND', 'CLF', 'UYW'];

/** Decimal places the currency uses (ISO 4217 minor unit), as the phone reports it, never below the known list. */
export function minorUnits(code: string): number {
  let places = 2;
  try {
    places = new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {}
  return OVER_TWO.includes(code) ? Math.max(places, 3) : places;
}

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
