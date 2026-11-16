/// <reference types="jest" />
// Rule 42e: every date format names the Western calendar, so a phone set to the Buddhist, Japanese or Islamic
// calendar shows the same year and month the app works with. A time-only format is fine either way.
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

const SRC = join(__dirname, '..', '..');
function files(d: string): string[] {
  return readdirSync(d).flatMap(n => {
    const p = join(d, n);
    if (n === '__tests__' || n === 'node_modules') return [];
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}

/** The date formats in one source file that do not pin the Western calendar. Reads each whole statement, not one
 *  line, so options written on the next line are still seen (41z: the old line-by-line check missed those), and
 *  catches toLocaleDateString, which uses the phone's calendar. */
function unpinned(src: string): string[] {
  const out: string[] = [];
  if (/toLocaleDateString\(|toLocaleTimeString\(|Date\([^)]*\)\.toLocaleString\(/.test(src)) out.push('date toLocale*');
  for (const m of src.matchAll(/new Intl\.DateTimeFormat\([^;]*/g))
    if (/year|month|day|weekday/.test(m[0]) && !/calendar: 'gregory'/.test(m[0])) out.push(m[0].slice(0, 60));
  return out;
}

it('41z: the check catches an unpinned format (on one line or several) and passes a pinned or time-only one', () => {
  expect(unpinned("const f = new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short' });")).toHaveLength(1);
  expect(unpinned("const f = new Intl.DateTimeFormat(loc, {\n  day: 'numeric',\n  month: 'short',\n});")).toHaveLength(1);
  expect(unpinned('const s = new Date(t).toLocaleDateString();')).toEqual(['date toLocale*']);
  expect(unpinned("new Intl.DateTimeFormat(loc, {\n  calendar: 'gregory',\n  day: 'numeric',\n}).format(d);")).toEqual([]);
  expect(unpinned("new Intl.DateTimeFormat(loc, { hour: 'numeric', minute: '2-digit' });")).toEqual([]);
});

it('every Intl date format pins the Western calendar', () => {
  const bad: string[] = [];
  for (const f of files(SRC)) for (const what of unpinned(readFileSync(f, 'utf8'))) bad.push(`${f} (${what})`);
  expect(bad).toEqual([]);
});

it.each(['th-TH', 'ja-JP-u-ca-japanese', 'en-US-u-ca-islamic', 'en-GB-u-ca-buddhist'])('%s gives 2026 with the pinned calendar', loc => {
  const s = new Intl.DateTimeFormat(loc, { calendar: 'gregory', day: 'numeric', month: 'short', year: 'numeric', numberingSystem: 'latn' })
    .format(new Date(Date.UTC(2026, 9, 13, 12)));
  expect(s).toContain('2026');
});
