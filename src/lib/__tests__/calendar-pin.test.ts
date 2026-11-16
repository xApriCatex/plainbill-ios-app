/// <reference types="jest" />
// Rule 42e: every date format names the Western calendar, so a phone set to the Buddhist, Japanese or Islamic
// calendar shows the same year and month the app works with. A time-only format is fine either way.
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

import { callArgs } from './scan-jsx';

const SRC = join(__dirname, '..', '..');
function files(d: string): string[] {
  return readdirSync(d).flatMap(n => {
    const p = join(d, n);
    if (n === '__tests__' || n === 'node_modules') return [];
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}

const PINNED = /\bcalendar\s*:\s*['"]gregory['"]/;
const DATE_PART = /\b(?:year|month|day|weekday|era|dateStyle)\b/;
const TIME_ONLY = /\b(?:hour|minute|second|timeStyle)\b/;

/**
 * The date formats in one source file that do not pin the Western calendar, and toLocaleDateString, which uses the
 * phone's calendar. 42u: each call is judged on its own arguments (read to its closing bracket, across lines), so a
 * pinned format beside an unpinned one no longer hides it; a format with no options, or options passed in from
 * elsewhere, shows a date and must be pinned.
 */
function unpinned(src: string): string[] {
  const out: string[] = [];
  if (/\.toLocaleDateString\s*\(|\.toLocaleTimeString\s*\(|Date\([^)]*\)\s*\.toLocaleString\s*\(/.test(src)) out.push('date toLocale*');
  for (const args of callArgs(src, ['toLocaleString']))
    if (DATE_PART.test(args) && !PINNED.test(args)) out.push(`toLocaleString(${args.slice(0, 50)})`);
  for (const args of callArgs(src, ['Intl\\s*\\.\\s*DateTimeFormat'])) {
    if (PINNED.test(args)) continue;
    if (TIME_ONLY.test(args) && !DATE_PART.test(args)) continue;
    out.push(`DateTimeFormat(${args.replace(/\s+/g, ' ').slice(0, 50)})`);
  }
  return out;
}

it('41z: the check catches an unpinned format (on one line or several) and passes a pinned or time-only one', () => {
  expect(unpinned("const f = new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short' });")).toHaveLength(1);
  expect(unpinned("const f = new Intl.DateTimeFormat(loc, {\n  day: 'numeric',\n  month: 'short',\n});")).toHaveLength(1);
  expect(unpinned('const s = new Date(t).toLocaleDateString();')).toEqual(['date toLocale*']);
  expect(unpinned("new Intl.DateTimeFormat(loc, {\n  calendar: 'gregory',\n  day: 'numeric',\n}).format(d);")).toEqual([]);
  expect(unpinned("new Intl.DateTimeFormat(loc, { hour: 'numeric', minute: '2-digit' });")).toEqual([]);
});

it('42u: each format is judged by its own options, even split across lines or beside a pinned one', () => {
  const two = "const f = { a: new Intl.DateTimeFormat(loc, { month: 'long', calendar: 'gregory' }), b: new Intl.DateTimeFormat(loc, { month: 'short' }) };";
  expect(unpinned(two)).toHaveLength(1);
  expect(unpinned("const f = new Intl.DateTimeFormat(\n  loc,\n  { day: 'numeric',\n    calendar: 'gregory' },\n);")).toEqual([]);
  expect(unpinned('const f = new Intl.DateTimeFormat(loc);')).toHaveLength(1);
  expect(unpinned('const f = Intl.DateTimeFormat(loc, opts);')).toHaveLength(1);
  expect(unpinned("const s = d.toLocaleString('en-GB', { month: 'long' });")).toHaveLength(1);
  expect(unpinned("const s = n.toLocaleString('en-US');")).toEqual([]);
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
