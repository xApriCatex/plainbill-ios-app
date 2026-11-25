// Rule sweep 2026-11-25: APP-CHECKLIST 43cf, 43cj, 43cm and 43da.
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

import { _resetBursts, oncePerBurst } from '../burst';
import * as model from '../model';
import { emptyBusiness, type Data } from '../model';
import * as ops from '../ops';
import * as theme from '@/ui/theme';

// Looked up when called, so the other tests here still run before these two exist.
const docLink = (...a: [number, number, boolean?]) => (model as unknown as { docLink: (...x: unknown[]) => unknown }).docLink(...a);
const openedIn = (p: unknown, era: number) => (model as unknown as { openedIn: (...x: unknown[]) => unknown }).openedIn(p, era);

describe('43cm: times stay in order when the clock is set back', () => {
  afterEach(() => jest.restoreAllMocks());

  it('the double-tap guard uses the steady clock: a clock change between two taps still makes one record', () => {
    _resetBursts();
    const wall = jest.spyOn(Date, 'now');
    let made = 0;
    wall.mockReturnValue(1_000_000);
    oncePerBurst('new:INV', () => made++);
    wall.mockReturnValue(1_000_000 - 60_000); // set back a minute
    oncePerBurst('new:INV', () => made++);
    wall.mockReturnValue(1_000_000 + 60_000); // set forward a minute
    oncePerBurst('new:INV', () => made++);
    expect(made).toBe(1);
  });

  it('a document changed after the clock was set back is still the newest', () => {
    const empty: Data = { business: emptyBusiness(), clients: [], docs: [], items: [] };
    const a = ops.newDoc(empty, 'INV', 20000, 1_000_000);
    const b = ops.newDoc(a.data, 'INV', 20000, 2_000_000);
    // The clock is set back: the next change still sorts after both.
    const edited = ops.editDoc(b.data, a.id, { notes: 'x' }, 500);
    const first = edited.docs.find(d => d.id === a.id)!;
    expect(first.updatedAt).toBeGreaterThan(2_000_000);
    const c = ops.newDoc(edited, 'INV', 20000, 500);
    expect(c.data.docs.find(d => d.id === c.id)!.updatedAt).toBeGreaterThan(first.updatedAt);
    const dup = ops.duplicate(c.data, a.id, 20000, 500)!;
    expect(dup.data.docs.find(d => d.id === dup.id)!.updatedAt).toBeGreaterThan(first.updatedAt + 1);
  });
});

describe('43cj: a document screen opened before a restore knows the book changed', () => {
  it('a link remembers its book; after a restore it no longer matches, a new link does', () => {
    const before = docLink(5, 0);
    expect(openedIn(before, 0)).toBe(0);
    expect(openedIn(before, 1)).not.toBe(1);
    expect(openedIn(docLink(5, 1, true), 1)).toBe(1);
    expect(docLink(5, 1, true)).toEqual({ id: '5', era: '1', fresh: '1' });
    // A link made without one (an old deep link) counts as this book.
    expect(openedIn({ id: '5' }, 3)).toBe(3);
  });
});

describe('43cf: screens never write to storage themselves', () => {
  const root = join(__dirname, '..', '..');
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap(n => {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) return n === '__tests__' ? [] : files(p);
      return /\.tsx?$/.test(n) ? [p] : [];
    });
  it('every save from a screen goes through the store, whose failure banner covers it', () => {
    const offenders: string[] = [];
    for (const f of [...files(join(root, 'app')), ...files(join(root, 'ui'))]) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/from '([^']+)'/g)) {
        if (/storage|expo-file-system|expo-secure-store|async-storage/.test(m[1])) offenders.push(`${f}: ${m[1]}`);
      }
      // From the files module a screen may only read (show the logo, read a picked backup).
      for (const m of src.matchAll(/import \{([^}]*)\} from '@\/lib\/files'/g)) {
        for (const name of m[1].split(',').map(s => s.trim()).filter(Boolean)) {
          if (!['logoSrc', 'readPicked', 'mimeOf'].includes(name)) offenders.push(`${f}: files.${name}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('43da: every text colour reaches 4.5:1 on every background it sits on', () => {
  const rgb = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const lum = (c: number[]) => {
    const [r, g, b] = c.map(v => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: number[], b: number[]) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  // A pressed button is drawn at 75% opacity over the page.
  const fade = (c: number[], under: number[], a = 0.75) => c.map((v, i) => Math.round(v * a + under[i] * (1 - a)));
  const palettes = (theme as unknown as { palettes?: Record<string, Record<string, string>> }).palettes;

  it('the palettes are there to check', () => {
    expect(Object.keys(palettes ?? {})).toEqual(['light', 'dark']);
  });

  for (const name of ['light', 'dark']) {
    it(`${name}: text, captions, paid, overdue and links on page, card, pressed row and banner; buttons at rest and pressed`, () => {
      const p = palettes![name];
      const low: string[] = [];
      const check = (what: string, fg: number[], bg: number[]) => {
        const r = ratio(fg, bg);
        if (r < 4.5) low.push(`${what} ${r.toFixed(2)}`);
      };
      for (const fg of ['text', 'muted', 'keep', 'toss', 'primary']) {
        for (const bg of ['bg', 'card', 'photoBg', 'banner']) check(`${fg} on ${bg}`, rgb(p[fg]), rgb(p[bg]));
      }
      const page = rgb(p.bg);
      check('primary button', rgb(p.onPrimary), rgb(p.primary));
      check('primary button pressed', fade(rgb(p.onPrimary), page), fade(rgb(p.primary), page));
      check('secondary button pressed', fade(rgb(p.text), page), fade(rgb(p.card), page));
      check('plain button pressed', fade(rgb(p.text), page), page);
      expect(low).toEqual([]);
    });
  }
});
