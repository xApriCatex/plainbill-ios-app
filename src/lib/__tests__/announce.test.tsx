/// <reference types="node" />
// Rule 41l standing check: iOS ignores accessibilityLiveRegion, so any screen or component that marks a message as
// live must also speak it on iOS (AccessibilityInfo.announceForAccessibility, or the app's helper), or say why not
// with a `no-announce:` comment.
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

const src = join(__dirname, '..', '..');
const roots: string[] = ['app','ui','components'].map((r: string) => join(src, r)).filter(existsSync);
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap(f => {
    const p = join(dir, f);
    if (f === '__tests__') return [];
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
  });

/** True when a file marks a live region but never speaks it on iOS and gives no reason. */
const silentOnIos = (s: string) => s.includes('accessibilityLiveRegion') && !/announceForAccessibility\(|no-announce:/.test(s);

describe('screens with live regions speak on iOS', () => {
  it('scans at least one source folder', () => {
    expect(roots.length).toBeGreaterThan(0);
  });
  it('41z: the check catches a silent live region and passes a spoken one, a reasoned one, or none', () => {
    expect(silentOnIos('<Text accessibilityLiveRegion="polite">{msg}</Text>')).toBe(true);
    expect(silentOnIos('AccessibilityInfo.announceForAccessibility(msg);\n<Text accessibilityLiveRegion="polite" />')).toBe(false);
    expect(silentOnIos('// no-announce: read with the button\n<Text accessibilityLiveRegion="polite" />')).toBe(false);
    expect(silentOnIos('<Text>{msg}</Text>')).toBe(false);
  });
  for (const root of roots) {
    for (const f of files(root)) {
      const s = readFileSync(f, 'utf8');
      if (!s.includes('accessibilityLiveRegion')) continue;
      it(`${f.slice(src.length + 1)} speaks its notices on iOS`, () => {
        expect(silentOnIos(s)).toBe(false);
      });
    }
  }
});
