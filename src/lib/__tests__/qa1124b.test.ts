/// <reference types="jest" />
/// <reference types="node" />
/* eslint-disable @typescript-eslint/no-require-imports */
// QA sweep 2026-11-24, round 2: one test per problem the outside re-read found
// (reports/qa-sweep-2026-11-24-plainbill-ios-reread.md). Each failed on the code before its fix (14a5cd9).
import { readFileSync } from 'fs';
import { join } from 'path';

jest.setTimeout(30000);

// ---------- fakes: the phone's file, keychain, logo, share sheet and App Store ----------
const mockSecrets: Record<string, string> = {};
let mockSecretReads: 'ok' | 'broken' = 'ok';
let mockSecretWrites: 'ok' | 'broken' = 'ok';
const mockFiles: Record<string, string> = {};
let mockWriteFails = false;
let mockReadFails = false;
let mockLogo: string | null = null;
let mockFullAfterShare = false;
let mockShares = 0;
let mockDuringPdf: (() => Promise<void>) | null = null;

jest.mock('../storage', () => ({
  readText: async (n: string) => {
    if (mockReadFails) throw new Error('busy');
    return n in mockFiles ? mockFiles[n] : null;
  },
  writeText: async (n: string, t: string) => {
    if (mockBeforeWrite) await mockBeforeWrite(n);
    if (mockWriteFails) throw new Error('full');
    mockFiles[n] = t;
  },
  readSecret: async (k: string) => (mockSecretReads === 'broken' ? undefined : (mockSecrets[k] ?? null)),
  writeSecret: async (k: string, v: string) => {
    if (mockSecretWrites === 'broken') return false;
    mockSecrets[k] = v;
    return true;
  },
}));
jest.mock('../files', () => ({
  saveLogo: (_b: string, ext: string) => `logo-1.${ext}`,
  deleteLogo: () => {},
  logoDataUri: async () => null,
  logoBase64: async (name: string | null) => (name ? mockLogo : null),
  cacheText: (n: string) => n,
  clearOldShares: () => {},
  clearOldLogos: () => {},
}));
jest.mock('../share', () => ({
  pdfFile: async () => {
    if (mockDuringPdf) await mockDuringPdf();
    return 'file.pdf';
  },
  shareFile: async () => {
    mockShares++;
    if (mockFullAfterShare) mockWriteFails = true;
    return true;
  },
}));
jest.mock('expo-localization', () => ({ getLocales: () => [{ languageTag: 'en-US', currencyCode: 'USD' }] }));

const mockKit = {
  owned: false,
  connects: true,
  products: [{ id: 'app.plainbill.unlimited', displayPrice: '$4.99' }] as { id: string; displayPrice: string }[] | 'throws',
  fetches: 0,
  onPurchase: undefined as undefined | ((p: { productId: string }) => void),
};
jest.mock(
  'expo-iap',
  () => ({
    ErrorCode: { UserCancelled: 'user-cancelled' },
    initConnection: async () => mockKit.connects,
    getAvailablePurchases: async () => (mockKit.owned ? [{ productId: 'app.plainbill.unlimited' }] : []),
    finishTransaction: async () => undefined,
    restorePurchases: async () => undefined,
    fetchProducts: async () => {
      mockKit.fetches++;
      if (mockKit.products === 'throws') throw new Error('no store');
      return mockKit.products;
    },
    requestPurchase: async () => undefined,
    purchaseUpdatedListener: (f: (p: { productId: string }) => void) => {
      mockKit.onPurchase = f;
      return { remove() {} };
    },
    purchaseErrorListener: () => ({ remove() {} }),
  }),
  { virtual: true },
);

const clear = (o: Record<string, string>) => Object.keys(o).forEach(k => delete o[k]);
const tick = () => new Promise(r => setTimeout(r, 0));
const SKU = 'app.plainbill.unlimited';

beforeEach(() => {
  clear(mockFiles);
  clear(mockSecrets);
  mockSecretReads = 'ok';
  mockSecretWrites = 'ok';
  mockWriteFails = false;
  mockReadFails = false;
  mockLogo = null;
  mockFullAfterShare = false;
  mockShares = 0;
  mockDuringPdf = null;
  Object.assign(mockKit, { owned: false, connects: true, fetches: 0, onPurchase: undefined });
  mockKit.products = [{ id: SKU, displayPrice: '$4.99' }];
});

/** A fresh start of the app code. [keep]: the phone's files stay as they were (a restart, not a new phone). */
function app(keep = false) {
  jest.resetModules();
  if (!keep) clear(mockFiles);
  const store = require('../store') as typeof import('../store');
  const send = require('../send') as typeof import('../send');
  const u = require('../unlock.native') as typeof import('../unlock.native');
  return { store, send, u };
}
type Store = typeof import('../store');
const lineOf = (store: Store, docId: number) => store.getState().data.items.find(i => i.docId === docId)!;
function invoice(store: Store, cents = 100) {
  const id = store.createDoc('INV');
  store.editItem(lineOf(store, id).id, { description: 'Labour', unitCents: cents });
  return id;
}
/** A book saved with one invoice whose line then lost its price in a damaged file, opened again. */
async function damagedBook() {
  const first = app();
  await first.store.init();
  invoice(first.store);
  await first.store.flush();
  const raw = JSON.parse(mockFiles['plainbill.json']);
  delete raw.items[0].unitCents;
  mockFiles['plainbill.json'] = JSON.stringify(raw);
  const again = app(true);
  await again.store.init();
  return again;
}
const backupOf = (store: Store, sent: string[] = [], change?: (o: Record<string, any>) => void) => {
  const o = JSON.parse(require('../backup').exportBackup(store.getState().data, null, Date.now(), sent));
  change?.(o);
  return JSON.stringify(o);
};

// ---------- round 2: the outside re-read (reports/qa-sweep-2026-11-24-plainbill-ios-reread.md) ----------
let mockBeforeWrite: ((name: string) => Promise<unknown>) | null = null;
beforeEach(() => {
  mockBeforeWrite = null;
});

describe('R1 (C6): only digits and the two marks make an amount', () => {
  it('1-234.50, 1/234 and 1e003 are refused; real groupings still read', () => {
    const { parseCents } = require('../money') as typeof import('../money');
    expect(parseCents('1-234.50', '.')).toBeNull();
    expect(parseCents('1/234', '.')).toBeNull();
    expect(parseCents('1e003', '.')).toBeNull();
    expect(parseCents('1,234.50', '.')).toBe(123450);
    expect(parseCents("1'234.50", '.')).toBe(123450);
    expect(parseCents('1 234,50', ',')).toBe(123450);
    expect(parseCents('-12.50', '.')).toBe(-1250);
  });
});

describe('C1b: a file iOS will not let the app read is never taken for a missing one', () => {
  type F = { text: string; denied?: boolean };
  function adapter(files: Record<string, F>) {
    jest.resetModules();
    jest.doMock('expo-file-system', () => {
      class File {
        name: string;
        constructor(_d: unknown, name: string) {
          this.name = name;
        }
        // As expo-file-system on iOS: "exists" is false when read permission is missing.
        get exists() {
          const f = files[this.name];
          return !!f && !f.denied;
        }
        async text() {
          const f = files[this.name];
          if (!f) throw new Error('The file couldn’t be opened because there is no such file.');
          if (f.denied) throw new Error(`Missing permission for uri: file:///doc/${this.name}`);
          return f.text;
        }
      }
      return { File, Paths: { document: 'doc' } };
    });
    jest.doMock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => {} }));
    return jest.requireActual('../storage.native') as typeof import('../storage.native');
  }
  it('a refused main file throws; the older copy is not opened', async () => {
    const s = adapter({ 'plainbill.json': { text: 'newer', denied: true }, 'plainbill.json.old': { text: 'older' } });
    await expect(s.readText('plainbill.json')).rejects.toThrow(/permission/i);
  });
  it('a main file that is really gone still falls back to the older copy, and none gives null', async () => {
    expect(await adapter({ 'plainbill.json.old': { text: 'older' } }).readText('plainbill.json')).toBe('older');
    expect(await adapter({}).readText('plainbill.json')).toBeNull();
  });
});

describe('R2: a damaged discount over 100% is kept at 100%, never dropped to none', () => {
  it('the repaired invoice still bills nothing, and is counted as repaired', async () => {
    const first = app();
    await first.store.init();
    invoice(first.store, 10000);
    await first.store.flush();
    const raw = JSON.parse(mockFiles['plainbill.json']);
    raw.docs[0].discountRate = 150_000;
    mockFiles['plainbill.json'] = JSON.stringify(raw);
    const { store } = app(true);
    await store.init();
    const { FULL_RATE, totals } = require('../money') as typeof import('../money');
    const doc = store.getState().data.docs[0];
    expect(doc.discountRate).toBe(FULL_RATE);
    expect(store.getState().repaired).toBeGreaterThan(0);
    expect(totals(store.getState().data.items.filter(i => i.docId === doc.id), doc.discountRate, doc.taxRate).total).toBe(0n);
  });
});

describe('R3: a lost price is never offered as a suggestion', () => {
  it('a line waiting for its price gives no "Labour, $0.00"', async () => {
    const { store } = await damagedBook();
    const { suggestions } = require('../ops') as typeof import('../ops');
    expect(suggestions(store.getState().data, 'Lab', undefined, 4, 'USD')).toEqual([]);
  });
});

describe('R4: Try again knows what was typed under the could-not-read warning', () => {
  it('nothing typed: no question; a change: the screens ask first', async () => {
    const first = app();
    await first.store.init();
    invoice(first.store);
    await first.store.flush();
    mockReadFails = true;
    const { store } = app(true);
    await store.init();
    expect(store.getState().loadFailed).toBe(true);
    expect(store.editedUnderWarning()).toBe(false);
    store.editBusiness({ name: 'Typed under the warning' });
    expect(store.editedUnderWarning()).toBe(true);
    mockReadFails = false;
    expect(await store.retryLoad()).toBe(true);
    expect(store.editedUnderWarning()).toBe(false);
  });
});

describe('R5: a refund written to one copy is not undone by an older "owned" in the other', () => {
  it('the newest copy wins; old untimed copies count as oldest', () => {
    const { newestCopy } = require('../unlock.native') as typeof import('../unlock.native');
    expect(newestCopy('0:200', '1:100')).toBe('0');
    expect(newestCopy('1:300', '0:100')).toBe('1');
    expect(newestCopy('0:5', '1')).toBe('0');
    expect(newestCopy('1', '0')).toBe('1');
    expect(newestCopy(undefined, null)).toBeNull();
    expect(newestCopy('junk', '1:9')).toBe('1');
  });
  it('offline start: a newer "not owned" in the keychain beats an old "owned" file', async () => {
    mockSecrets.unlimited = '0:200';
    mockFiles['unlimited.flag'] = '1';
    mockKit.connects = false;
    const { u } = app(true);
    await u.startUnlock();
    expect(u.isUnlimited()).toBe(false);
  });
});

describe('R6: the free send is counted in the same save as the invoice turning Sent', () => {
  it('the book on disk the moment the send returns holds both', async () => {
    const { store, send } = app();
    await store.init();
    const id = invoice(store);
    await store.flush();
    mockSecretWrites = 'broken';
    mockBeforeWrite = () => tick();
    expect((await send.sendPdf(id)).result).toBe('sent');
    const disk = JSON.parse(mockFiles['plainbill.json']);
    expect(disk.docs.find((d: { id: number }) => d.id === id).status).toBe('SENT');
    expect(disk.sent).toHaveLength(1);
  });
});

describe('R7: a restore that fails leaves no imported count in the keychain', () => {
  it('a keychain read that comes back during the failed save does not take the provisional list', async () => {
    mockSecretReads = 'broken';
    const { store } = app();
    await store.init();
    invoice(store);
    await store.flush();
    const c = store.readBackupText(backupOf(store, ['2026-11:INV-0009']));
    mockBeforeWrite = async () => {
      mockBeforeWrite = null;
      mockSecretReads = 'ok';
      await store.reloadSentIfNeeded();
      mockWriteFails = true;
    };
    await expect(store.restore(c)).rejects.toThrow();
    expect(store.getState().sent).not.toContain('2026-11:INV-0009');
    expect(mockSecrets.sent ?? '[]').not.toContain('INV-0009');
  });
});

describe('R8: the numbers-full notice never sends people to a restore that cannot help', () => {
  it('says nothing about restoring', () => {
    expect(require('../ops').NUMBERS_FULL).not.toMatch(/restore/i);
  });
});

describe('R9: a damaged list of counted sends in the book is a repair, not a silent drop', () => {
  it('a wrong type or a bad entry keeps the file aside and shows the notice', async () => {
    for (const bad of ['garbage', ['2026-11:INV-0001', 5]]) {
      const first = app();
      await first.store.init();
      invoice(first.store);
      await first.store.flush();
      const raw = JSON.parse(mockFiles['plainbill.json']);
      raw.sent = bad;
      mockFiles['plainbill.json'] = JSON.stringify(raw);
      const { store } = app(true);
      await store.init();
      expect(store.getState().repaired).toBeGreaterThan(0);
      expect(mockFiles['plainbill.damaged.json']).toBeDefined();
    }
  });
});

describe('R10: Try again puts the book copy of the counts back in the keychain', () => {
  it('three counts only in the file reach the keychain on Try again', async () => {
    const first = app();
    await first.store.init();
    invoice(first.store);
    await first.store.flush();
    const raw = JSON.parse(mockFiles['plainbill.json']);
    raw.sent = ['2026-11:INV-0001', '2026-11:INV-0002', '2026-11:INV-0003'];
    mockFiles['plainbill.json'] = JSON.stringify(raw);
    clear(mockSecrets);
    mockReadFails = true;
    const { store } = app(true);
    await store.init();
    mockReadFails = false;
    expect(await store.retryLoad()).toBe(true);
    expect(JSON.parse(mockSecrets.sent)).toHaveLength(3);
  });
});

describe('R11 (H7): each invoice counts once across two phones, and odd numbers still make keys', () => {
  it('the same invoice in two months is one count, the earliest', () => {
    const sends = require('../sends') as typeof import('../sends');
    expect(sends.merge(['2026-12:INV-0001'], ['2026-11:INV-0001', '2026-11:INV-0002']).sort()).toEqual([
      '2026-11:INV-0001',
      '2026-11:INV-0002',
    ]);
    expect(sends.isSentKey('2026-11:\nINV-0001')).toBe(true);
  });
  it('a restore of an overlapping history uses no extra slot', async () => {
    const { store } = app();
    await store.init();
    invoice(store);
    store.countSend('INV-0001', new Date(2026, 11, 3));
    await store.restore(store.readBackupText(backupOf(store, ['2026-11:INV-0001'])));
    expect(store.getState().sent).toEqual(['2026-11:INV-0001']);
  });
});

describe('R12: the sent-but-not-saved message fits any document', () => {
  it('never says draft or invoice', () => {
    const { SENT_UNSAVED } = require('../send') as typeof import('../send');
    expect(SENT_UNSAVED).not.toMatch(/draft|invoice/i);
  });
});

describe('C2b: older readers still see a marked line as blocked', () => {
  it('the backup says review: true and names the part separately; this app reads the part back', async () => {
    const { store } = await damagedBook();
    const text = backupOf(store);
    const line = JSON.parse(text).items[0];
    expect(line.review).toBe(true);
    expect(line.reviewPart).toBe('price');
    expect(store.readBackupText(text).data.items[0].review).toBe('price');
  });
});

describe('H3b: copies of an old document in money Plainbill cannot bill in use the business money', () => {
  it('duplicate and turn into invoice', async () => {
    const { store } = app();
    await store.init();
    const inv = invoice(store);
    store.editDoc(inv, { currency: 'KWD' });
    const copy = store.duplicate(inv)!;
    expect(store.getState().data.docs.find(d => d.id === copy)!.currency).toBe('USD');
    const est = store.createDoc('EST');
    store.editDoc(est, { currency: 'KWD' });
    const made = store.convertToInvoice(est)!;
    expect(store.getState().data.docs.find(d => d.id === made)!.currency).toBe('USD');
  });
});

describe('H5b: a free send waits while the count cannot be read', () => {
  it('a keychain unreadable even when asked again refuses the free send with a plain reason', async () => {
    mockSecretReads = 'broken';
    const { store, send } = app();
    await store.init();
    const id = invoice(store);
    const r = await send.sendPdf(id);
    expect(r.result).toBe('failed');
    expect(mockShares).toBe(0);
  });
});
