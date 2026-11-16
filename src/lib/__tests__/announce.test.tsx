/// <reference types="node" />
// Rule 41l standing check: iOS ignores accessibilityLiveRegion, so any screen or component that marks a message as
// live must also speak it on iOS (AccessibilityInfo.announceForAccessibility, or the app's helper), or say why not
// with a `no-announce:` comment.
// 42u: each live region is judged on its own, read whole across lines: its own words (or the value it shows) must be
// in an announce call, or its reason must sit on it or just above it. One spoken notice no longer covers a file.
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

import { liveRegionCount, liveRegionTags, silentNotices } from './scan-jsx';

const src = join(__dirname, '..', '..');
const roots: string[] = ['app', 'ui', 'components'].map((r: string) => join(src, r)).filter(existsSync);
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap(f => {
    const p = join(dir, f);
    if (f === '__tests__') return [];
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
  });

describe('screens with live regions speak on iOS', () => {
  it('scans at least one source folder', () => {
    expect(roots.length).toBeGreaterThan(0);
  });
  it('41z: the check catches a silent live region and passes a spoken one, a reasoned one, or none', () => {
    expect(silentNotices('<Text accessibilityLiveRegion="polite">{msg}</Text>')).toEqual(['msg']);
    expect(silentNotices('AccessibilityInfo.announceForAccessibility(msg);\n<Text accessibilityLiveRegion="polite">{msg}</Text>')).toEqual([]);
    expect(silentNotices('// no-announce: read with the button\n<Text accessibilityLiveRegion="polite" />')).toEqual([]);
    expect(silentNotices('<Text>{msg}</Text>')).toEqual([]);
  });
  it('42u: a second notice in a file that speaks its first is still judged', () => {
    const two = [
      "AccessibilityInfo.announceForAccessibility('Saved to the phone');",
      '<Text accessibilityLiveRegion="polite">Saved to the phone</Text>',
      '<View />',
      '<View />',
      '<View />',
      '<View />',
      '<Text',
      '  style={s}',
      '  accessibilityLiveRegion="polite">',
      '  Could not reach the printer',
      '</Text>',
    ].join('\n');
    expect(silentNotices(two)).toEqual(['Could not reach the']);
  });
  it('42u: a reason far above a notice does not cover it', () => {
    const far = '// no-announce: shown with the button\n' + '\n'.repeat(10) + '<Text accessibilityLiveRegion="polite">{msg}</Text>';
    expect(silentNotices(far)).toEqual(['msg']);
  });
  for (const root of roots) {
    for (const f of files(root)) {
      const s = readFileSync(f, 'utf8');
      if (!s.includes('accessibilityLiveRegion')) continue;
      it(`${f.slice(src.length + 1)} speaks each of its notices on iOS`, () => {
        expect(liveRegionTags(s).length).toBe(liveRegionCount(s));
        expect(silentNotices(s)).toEqual([]);
      });
    }
  }
});
