/// <reference types="jest" />
/* eslint-disable @typescript-eslint/no-require-imports */
// Codex's read of 1.0.2 (2026-11-28): the phone's file and keychain layer, and the backup logo check.
jest.setTimeout(30000);

describe('C1: only a clear "not there" lets the older copy open', () => {
  type F = { text: string; refused?: string };
  function adapter(files: Record<string, F>, listing: 'ok' | 'throws' = 'ok') {
    jest.resetModules();
    jest.doMock('expo-file-system', () => {
      class File {
        name: string;
        constructor(_d: unknown, name: string) {
          this.name = name;
        }
        get exists() {
          const f = files[this.name];
          return !!f && !f.refused;
        }
        async text() {
          const f = files[this.name];
          if (!f) throw new Error(`The file “${this.name}” couldn’t be opened because there is no such file.`);
          if (f.refused) throw new Error(f.refused);
          return f.text;
        }
      }
      class Directory {
        list() {
          if (listing === 'throws') throw new Error('Missing permission for uri: file:///doc');
          return Object.keys(files).map(name => ({ name }));
        }
      }
      return { File, Directory, Paths: { document: 'doc' } };
    });
    jest.doMock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => {} }));
    return jest.requireActual('../storage.native') as typeof import('../storage.native');
  }
  const COCOA_257 = 'The file “plainbill.json” couldn’t be opened because you don’t have permission to view it. (NSCocoaErrorDomain Code=257)';
  const LOCKED = 'Error Domain=NSCocoaErrorDomain Code=256 "The file couldn’t be opened."';

  it('a main file that is there but will not read throws, whatever the error says', async () => {
    for (const refused of [COCOA_257, LOCKED]) {
      const s = adapter({ 'plainbill.json': { text: 'newer', refused }, 'plainbill.json.old': { text: 'older' } });
      await expect(s.readText('plainbill.json')).rejects.toThrow();
    }
  });
  it('when the folder cannot be listed, only a not-found error counts as missing', async () => {
    const s = adapter({ 'plainbill.json': { text: 'newer', refused: LOCKED }, 'plainbill.json.old': { text: 'older' } }, 'throws');
    await expect(s.readText('plainbill.json')).rejects.toThrow();
    expect(await adapter({ 'plainbill.json.old': { text: 'older' } }, 'throws').readText('plainbill.json')).toBe('older');
    // POSIX code 4 is an interrupted call, not "no such file".
    const posix4 = adapter({ 'plainbill.json': { text: 'newer', refused: 'Error Domain=NSPOSIXErrorDomain Code=4 "Interrupted system call"' }, 'plainbill.json.old': { text: 'older' } }, 'throws');
    await expect(posix4.readText('plainbill.json')).rejects.toThrow();
  });
  it('a fresh install (no files at all) still reads as empty, and a lost main file falls back to the copy', async () => {
    expect(await adapter({}).readText('plainbill.json')).toBeNull();
    expect(await adapter({}, 'throws').readText('plainbill.json')).toBeNull();
    expect(await adapter({ 'plainbill.json.old': { text: 'older' } }).readText('plainbill.json')).toBe('older');
  });
});

describe('C4: a keychain that never answers cannot hold the app', () => {
  function adapter(hang: 'read' | 'write') {
    jest.resetModules();
    jest.doMock('expo-file-system', () => ({ File: class {}, Directory: class {}, Paths: {} }));
    jest.doMock('expo-secure-store', () => ({
      getItemAsync: () => (hang === 'read' ? new Promise(() => {}) : Promise.resolve('x')),
      setItemAsync: () => (hang === 'write' ? new Promise(() => {}) : Promise.resolve()),
    }));
    return jest.requireActual('../storage.native') as typeof import('../storage.native');
  }
  afterEach(() => jest.useRealTimers());
  it('a write that gave up never tries again later, so it cannot land over a newer one', async () => {
    jest.resetModules();
    let calls = 0;
    jest.doMock('expo-file-system', () => ({ File: class {}, Directory: class {}, Paths: {} }));
    jest.doMock('expo-secure-store', () => ({
      getItemAsync: async () => null,
      // Each try takes 4 s and fails, so the first try ends after the 6 s limit has already answered.
      setItemAsync: () => {
        calls++;
        return new Promise((_r, rej) => setTimeout(() => rej(new Error('busy')), 4000));
      },
    }));
    const s = jest.requireActual('../storage.native') as typeof import('../storage.native');
    jest.useFakeTimers();
    const w = s.writeSecret('k', 'v');
    await jest.advanceTimersByTimeAsync(30_000);
    await expect(w).resolves.toBe(false);
    expect(calls).toBe(2); // tries at 0 s and 4.15 s; none after the limit answered at 6 s
  });
  it('a stalled write gives "not saved", a stalled read gives "could not read"', async () => {
    jest.useFakeTimers();
    const w = adapter('write').writeSecret('k', 'v');
    await jest.advanceTimersByTimeAsync(10_000);
    await expect(w).resolves.toBe(false);
    const r = adapter('read').readSecret('k');
    await jest.advanceTimersByTimeAsync(10_000);
    await expect(r).resolves.toBeUndefined();
  });
});

describe('C7: a backup logo whose picture data is empty is not a picture', () => {
  const { looksLikePicture } = require('../backup') as typeof import('../backup');
  const be = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const chunk = (t: string, data: number[]) => [...be(data.length), ...t.split('').map(c => c.charCodeAt(0)), ...data, 0, 0, 0, 0];
  const png = (idat: number[]) => {
    const bytes = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk('IHDR', [...be(1), ...be(1), 8, 6, 0, 0, 0]), ...chunk('IDAT', idat), ...chunk('IEND', [])];
    return btoa(String.fromCharCode(...bytes));
  };
  it('empty IDAT is refused; a real one still reads', () => {
    expect(looksLikePicture(png([]))).toBe(false);
    expect(looksLikePicture(png([0x78, 0x9c, 0x03, 0, 0, 0, 0, 1]))).toBe(false); // a zlib stream of nothing
    expect(looksLikePicture(png([0x78, 0x9c, 0x63, 0x60, 0, 0, 0, 2, 0, 1]))).toBe(true);
  });
});
