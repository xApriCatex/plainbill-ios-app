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

it('every Intl date format pins the Western calendar', () => {
  const bad: string[] = [];
  for (const f of files(SRC)) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (/new Intl\.DateTimeFormat\(/.test(line) && /(year|month|day|weekday)/.test(line) && !/calendar: 'gregory'/.test(line)) {
        bad.push(`${f}:${i + 1}`);
      }
    });
  }
  expect(bad).toEqual([]);
});

it.each(['th-TH', 'ja-JP-u-ca-japanese', 'en-US-u-ca-islamic', 'en-GB-u-ca-buddhist'])('%s gives 2026 with the pinned calendar', loc => {
  const s = new Intl.DateTimeFormat(loc, { calendar: 'gregory', day: 'numeric', month: 'short', year: 'numeric', numberingSystem: 'latn' })
    .format(new Date(Date.UTC(2026, 9, 13, 12)));
  expect(s).toContain('2026');
});
