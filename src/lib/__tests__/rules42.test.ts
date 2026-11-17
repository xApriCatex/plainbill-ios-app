// APP-CHECKLIST 42p: shared copies (PDFs, backups, spreadsheets) are cleared a day after they are made, and a clock
// moved back does not keep them forever.
import { legacyShare, SHARE_KEEP_MS, staleShare } from '../shareclean';

const NOW = 1_800_000_000_000;

describe('staleShare', () => {
  it('keeps a copy made within the last day, clears an older one', () => {
    expect(staleShare(String(NOW - 60_000), NOW)).toBe(false);
    expect(staleShare(String(NOW - SHARE_KEEP_MS), NOW)).toBe(false);
    expect(staleShare(String(NOW - SHARE_KEEP_MS - 1), NOW)).toBe(true);
  });
  it('clears copies stamped more than a day in the future (clock moved back)', () => {
    expect(staleShare(String(NOW + 2 * SHARE_KEEP_MS), NOW)).toBe(true);
    expect(staleShare(String(NOW + 1000), NOW)).toBe(false);
  });
  it('clears anything in the share folder not named by a time', () => {
    expect(staleShare('junk', NOW)).toBe(true);
    expect(staleShare('', NOW)).toBe(true);
  });
});

describe('legacyShare', () => {
  it('names the loose copies earlier versions left in the cache, and nothing else', () => {
    expect(legacyShare('Invoice INV-0001 Acme.pdf')).toBe(true);
    expect(legacyShare('Plainbill invoices 2026-11-16.csv')).toBe(true);
    expect(legacyShare('Plainbill backup 2026-11-16.json')).toBe(true);
    expect(legacyShare('book.json')).toBe(false);
    expect(legacyShare('logo-1.png')).toBe(false);
  });
});

describe('on the phone: share files go to a dated folder and old ones are cleared', () => {
  // A small in-memory cache folder standing in for expo-file-system.
  type Node = { dir: boolean; text?: string };
  const disk = new Map<string, Node>();
  const held = new Set<string>(); // paths another app still has open: deleting them fails
  function load() {
    jest.resetModules();
    jest.doMock('expo-file-system', () => {
      const join = (parts: unknown[]) =>
        parts.map(p => (typeof p === 'string' ? p : (p as { path: string }).path)).join('/');
      class File {
        path: string;
        constructor(...parts: unknown[]) {
          this.path = join(parts);
        }
        get name() {
          return this.path.split('/').pop() as string;
        }
        get exists() {
          return disk.has(this.path);
        }
        get uri() {
          return 'file://' + this.path;
        }
        create() {
          disk.set(this.path, { dir: false, text: '' });
        }
        write(t: string) {
          disk.set(this.path, { dir: false, text: t });
        }
        delete() {
          if (held.has(this.path)) throw new Error('in use');
          for (const k of [...disk.keys()]) if (k === this.path || k.startsWith(this.path + '/')) disk.delete(k);
        }
        move(to: File) {
          disk.set(to.path, disk.get(this.path) as Node);
          disk.delete(this.path);
          this.path = to.path;
        }
      }
      class Directory extends File {
        create() {
          const bits = this.path.split('/');
          for (let i = 1; i <= bits.length; i++) disk.set(bits.slice(0, i).join('/'), { dir: true });
        }
        list() {
          const out: File[] = [];
          for (const [k, v] of disk) {
            if (k.startsWith(this.path + '/') && !k.slice(this.path.length + 1).includes('/')) out.push(v.dir ? new Directory(k) : new File(k));
          }
          return out;
        }
      }
      return { File, Directory, Paths: { cache: 'cache', document: 'doc' } };
    });
    return jest.requireActual('../files.native') as typeof import('../files.native');
  }
  beforeEach(() => {
    disk.clear();
    held.clear();
    disk.set('cache', { dir: true });
  });

  // Rule 42w on the phone's files: logos nothing uses are removed at launch, one held open does not stop the rest, the
  // kept ones and every other file stay.
  it('42w: old logo files go at launch, the ones kept and other files stay, one held open does not stop the rest', () => {
    disk.set('doc', { dir: true });
    for (const n of ['logo-1.png', 'logo-2.jpg', 'logo-3.png', 'logo-4.png', 'plainbill.json', 'plainbill.damaged.json']) {
      disk.set(`doc/${n}`, { dir: false });
    }
    held.add('doc/logo-1.png');
    load().clearOldLogos(['logo-3.png', 'logo-2.jpg']);
    expect([...disk.keys()].filter(k => k.startsWith('doc/')).sort()).toEqual(
      ['doc/logo-1.png', 'doc/logo-2.jpg', 'doc/logo-3.png', 'doc/plainbill.damaged.json', 'doc/plainbill.json'],
    );
    held.clear();
    load().clearOldLogos(['logo-3.png']);
    expect(disk.has('doc/logo-1.png')).toBe(false);
    expect(disk.has('doc/logo-2.jpg')).toBe(false);
    expect(disk.has('doc/logo-3.png')).toBe(true);
  });

  // Rule 42w: one old copy still held open by another app does not stop the rest going, and goes itself next time.
  it('42w: an old copy still open elsewhere does not stop the others being cleared, and goes once it is free', () => {
    disk.set('cache/share', { dir: true });
    const older = `cache/share/${NOW - 3 * SHARE_KEEP_MS}`;
    const old = `cache/share/${NOW - 2 * SHARE_KEEP_MS}`;
    disk.set(older, { dir: true });
    disk.set(old, { dir: true });
    disk.set('cache/Invoice INV-0000 Old.pdf', { dir: false });
    held.add(older); // listed first, so it is tried first
    const f = load();
    f.clearOldShares(NOW);
    expect(disk.has(older)).toBe(true);
    expect(disk.has(old)).toBe(false);
    expect(disk.has('cache/Invoice INV-0000 Old.pdf')).toBe(false);
    held.clear();
    load().clearOldShares(NOW); // the next launch (nothing kept in memory)
    expect([...disk.keys()].filter(k => k.startsWith('cache/share/'))).toEqual([]);
  });

  it('a new spreadsheet lands in its own folder; day-old copies and loose old ones are gone, fresh ones stay', async () => {
    const day = SHARE_KEEP_MS;
    const now = Date.now();
    disk.set('cache/share', { dir: true });
    disk.set(`cache/share/${now - 2 * day}`, { dir: true });
    disk.set(`cache/share/${now - 2 * day}/Invoice INV-0001 Acme.pdf`, { dir: false });
    disk.set(`cache/share/${now - 60_000}`, { dir: true });
    disk.set(`cache/share/${now - 60_000}/Invoice INV-0002 Acme.pdf`, { dir: false });
    disk.set('cache/Invoice INV-0000 Old.pdf', { dir: false });
    disk.set('cache/Print', { dir: true });
    const f = load();
    const uri = await f.cacheText('Plainbill invoices 2026-11-16.csv', 'a,b');
    expect(uri).toMatch(/^file:\/\/cache\/share\/\d+\/Plainbill invoices 2026-11-16\.csv$/);
    expect(disk.has(`cache/share/${now - 2 * day}/Invoice INV-0001 Acme.pdf`)).toBe(false);
    expect(disk.has(`cache/share/${now - 2 * day}`)).toBe(false);
    expect(disk.has('cache/Invoice INV-0000 Old.pdf')).toBe(false);
    expect(disk.has(`cache/share/${now - 60_000}/Invoice INV-0002 Acme.pdf`)).toBe(true);
    expect(disk.has('cache/Print')).toBe(true);
  });

  it('clearing at app start removes copies more than a day old', () => {
    disk.set('cache/share', { dir: true });
    disk.set(`cache/share/${NOW - 3 * SHARE_KEEP_MS}`, { dir: true });
    disk.set(`cache/share/${NOW - 3 * SHARE_KEEP_MS}/Plainbill backup 2026-11-01.json`, { dir: false });
    load().clearOldShares(NOW);
    expect([...disk.keys()].filter(k => k.startsWith('cache/share/'))).toEqual([]);
  });
});
