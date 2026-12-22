/// <reference types="jest" />
/// <reference types="node" />
/* eslint-disable @typescript-eslint/no-require-imports */
// QA sweep 2026-11-24 (reports/qa-sweep-2026-11-24-plainbill-ios.md): one test per finding, C1 to L2. Each failed on
// the code before its fix.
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
  refunded: false,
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
    getAvailablePurchases: async ({ onlyIncludeActiveItemsIOS }: { onlyIncludeActiveItemsIOS: boolean }) => {
      const p = { productId: 'app.plainbill.unlimited', id: 'tx' };
      if (mockKit.owned) return [p];
      return mockKit.refunded && !onlyIncludeActiveItemsIOS ? [{ ...p, revocationDateIOS: 1 }] : [];
    },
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
  mockKit.refunded = false;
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

// ---------- C1: the main file is the truth; a read error locks and can be tried again ----------
describe('C1: a passing read error never opens the older copy', () => {
  type F = { text: string; fails?: number };
  const disk: Record<string, F> = {};
  function fileAdapter() {
    jest.resetModules();
    jest.doMock('expo-file-system', () => {
      class File {
        name: string;
        constructor(_d: unknown, name: string) {
          this.name = name;
        }
        get exists() {
          return this.name in disk;
        }
        async text() {
          const f = disk[this.name];
          if (f.fails) {
            f.fails--;
            throw new Error('busy');
          }
          return f.text;
        }
      }
      return { File, Paths: { document: 'doc' } };
    });
    jest.doMock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => {} }));
    return jest.requireActual('../storage.native') as typeof import('../storage.native');
  }
  beforeEach(() => Object.keys(disk).forEach(k => delete disk[k]));

  it('the newer main file is read again, not swapped for the older copy', async () => {
    disk['plainbill.json'] = { text: 'newer', fails: 1 };
    disk['plainbill.json.old'] = { text: 'older' };
    expect(await fileAdapter().readText('plainbill.json')).toBe('newer');
  });

  it('a main file that keeps failing throws (the store locks saving), never the older copy', async () => {
    disk['plainbill.json'] = { text: 'newer', fails: 99 };
    disk['plainbill.json.old'] = { text: 'older' };
    await expect(fileAdapter().readText('plainbill.json')).rejects.toThrow('busy');
  });

  it('the store locks on a failed read, and Try again opens the book and saves again', async () => {
    const first = app();
    await first.store.init();
    invoice(first.store);
    await first.store.flush();
    mockReadFails = true;
    const { store } = app(true);
    await store.init();
    expect(store.getState().loadFailed).toBe(true);
    mockReadFails = false;
    expect(await store.retryLoad()).toBe(true);
    expect(store.getState().data.docs).toHaveLength(1);
    expect(await store.flush()).toBe(true);
  });
});

// ---------- C2/C3: a line a damaged file left to check stays blocked until its missing number is given ----------
describe('C2: the check-this-line mark survives a backup and restore', () => {
  it('a restored backup still refuses to send the line with no price', async () => {
    const { store, send } = await damagedBook();
    expect(lineOf(store, store.getState().data.docs[0].id).review).toBeTruthy();
    await store.restore(store.readBackupText(backupOf(store)));
    const id = store.getState().data.docs[0].id;
    expect(lineOf(store, id).review).toBe('price');
    expect((await send.sendPdf(id)).result).toBe('failed');
  });
});

describe('C3: changing the quantity never confirms a lost price', () => {
  it('only typing the price clears a missing-price mark', async () => {
    const { store, send } = await damagedBook();
    const id = store.getState().data.docs[0].id;
    store.editItem(lineOf(store, id).id, { qtyMilli: 2000 });
    expect(lineOf(store, id).review).toBe('price');
    expect((await send.sendPdf(id)).result).toBe('failed');
    store.editItem(lineOf(store, id).id, { unitCents: 2500 });
    expect(lineOf(store, id).review).toBeUndefined();
    expect((await send.sendPdf(id)).result).toBe('sent');
  });
});

// ---------- C4: a discount is never more than 100% ----------
describe('C4: a discount over 100% is refused', () => {
  it('a backup with a 150% discount is refused before anything is replaced', async () => {
    const { store } = app();
    await store.init();
    invoice(store, 10000);
    const text = backupOf(store, [], o => {
      o.docs[0].discountRate = 150000;
      o.docs[0].discountBp = 15000;
    });
    expect(() => store.readBackupText(text)).toThrow(/damaged/);
  });

  it('the phone file repairs it, and totals never go below zero', () => {
    const { totals } = require('../money') as typeof import('../money');
    expect(totals([{ qtyMilli: 1000, unitCents: 10000 }], 150000, 0).total).toBe(0n);
  });
});

// ---------- C5: Unlimited is remembered twice ----------
describe('C5: a keychain that refuses the write never costs a buyer Unlimited offline', () => {
  it('reopened offline after a refused keychain write, it is still Unlimited', async () => {
    mockSecretWrites = 'broken';
    mockKit.owned = true;
    const first = app();
    await first.u.startUnlock();
    expect(first.u.isUnlimited()).toBe(true);
    await tick();
    mockKit.connects = false;
    const again = app(true);
    await again.u.startUnlock();
    expect(again.u.isUnlimited()).toBe(true);
  });
});

// ---------- C6: a misgrouped number is not an amount ----------
describe('C6: misplaced thousands marks are refused', () => {
  it('12,3.45 is not $123.45', () => {
    const { parseCents } = require('../money') as typeof import('../money');
    expect(parseCents('12,3.45', '.')).toBeNull();
    expect(parseCents("12'3.45", '.')).toBeNull();
    expect(parseCents('1,234.50', '.')).toBe(123450);
    expect(parseCents('1.234,50', ',')).toBe(123450);
  });
});

// ---------- H1: restore and the plan agree ----------
describe('H1: restore saying "none found" also ends Unlimited', () => {
  it('a refunded account is told none was found and is free', async () => {
    mockKit.owned = true;
    const { u } = app();
    await u.startUnlock();
    expect(u.isUnlimited()).toBe(true);
    mockKit.owned = false;
    expect(await u.restore()).toBe('none');
    expect(u.isUnlimited()).toBe(false);
  });
});

// ---------- H2: access is checked again just before the share sheet ----------
describe('H2: a refund while the PDF is made stops the fourth send', () => {
  it('no share sheet and no fourth count', async () => {
    const { store, send, u } = app();
    await store.init();
    await u.startUnlock();
    for (let k = 0; k < 3; k++) expect((await send.sendPdf(invoice(store))).result).toBe('sent');
    mockKit.owned = true;
    const purchase = { productId: SKU, id: 'tx' };
    mockKit.onPurchase!(purchase);
    expect(u.isUnlimited()).toBe(true);
    const fourth = invoice(store);
    const shares = mockShares;
    mockDuringPdf = async () => {
      mockKit.owned = false;
      mockKit.refunded = true;
      await u.refresh();
    };
    expect((await send.sendPdf(fourth)).result).toBe('limit');
    expect(mockShares).toBe(shares);
    expect(store.getState().sent).toHaveLength(3);
  });
});

// ---------- H3: new work never starts in a currency Plainbill cannot bill in ----------
describe('H3: a backup default currency that cannot be billed is replaced, and the person is told', () => {
  it('KWD gives way to the phone currency with a note; old documents keep theirs', async () => {
    const { store } = app();
    await store.init();
    invoice(store);
    const c = store.readBackupText(backupOf(store, [], o => (o.business.currency = 'KWD')));
    expect(c.data.business.currency).toBe('USD');
    expect(c.note).toMatch(/KWD/);
    await store.restore(c);
    const id = store.createDoc('INV');
    expect(store.getState().data.docs.find(d => d.id === id)!.currency).toBe('USD');
  });

  it('the phone file counts an unknown default currency as a repair', () => {
    const { repairData } = require('../repair') as typeof import('../repair');
    const { store } = app();
    const raw = { v: 1, ...store.getState().data, business: { ...store.getState().data.business, currency: 'ZZZ' } };
    const r = repairData(raw, 'USD', 20000)!;
    expect(r.fixed).toBeGreaterThan(0);
    expect(r.data.business.currency).toBe('USD');
  });
});

// ---------- H4: two documents never share a number ----------
describe('H4: no new document once the numbers run out', () => {
  it('creating stops with the numbering message instead of repeating the top number', async () => {
    const { MAX_NO } = require('../model') as typeof import('../model');
    const { store } = app();
    await store.init();
    const d = store.getState().data;
    store._reset({ ...d, business: { ...d.business, lastInvoiceNo: MAX_NO } });
    expect(store.numbersLeft('INV')).toBe(false);
    expect(() => store.createDoc('INV')).toThrow(store.NUMBERS_FULL);
    expect(store.getState().data.docs).toHaveLength(0);
    expect(store.numbersLeft('EST')).toBe(true);
  });
});

// ---------- H5: the counted free sends are never left out of a backup or a restore ----------
describe('H5: counted free sends travel whole', () => {
  it('no backup is made while the keychain list could not be read', async () => {
    mockSecretReads = 'broken';
    const { store, send } = app();
    await store.init();
    const r = await send.sendBackup();
    expect(r.result).toBe('failed');
    expect(mockShares).toBe(0);
  });

  it('a restore that says it worked keeps the counts after a restart, even if the keychain refused them', async () => {
    const month = (require('../sends') as typeof import('../sends')).monthOf(new Date());
    const key = `${month}:INV-0001`;
    const { store } = app();
    await store.init();
    mockSecretWrites = 'broken';
    await store.restore(store.readBackupText(backupOf(store, [key])));
    mockSecretWrites = 'ok';
    const again = app(true);
    await again.store.init();
    expect(again.store.getState().sent).toContain(key);
    expect(JSON.parse(mockSecrets.sent)).toContain(key); // the keychain is mended at that start
  });

  it('a counted send is also kept in the book file', async () => {
    const { store, send } = app();
    await store.init();
    mockSecretWrites = 'broken';
    expect((await send.sendPdf(invoice(store))).result).toBe('sent');
    await store.flush();
    expect(JSON.parse(mockFiles['plainbill.json']).sent).toHaveLength(1);
  });
});

// ---------- H6: a backup is never shared without its logo ----------
describe('H6: a missing logo file stops the backup', () => {
  it('refuses with a plain reason, and works once the logo is there', async () => {
    const { store, send } = app();
    await store.init();
    await store.setLogo('iVBORw0KGgo', 'png');
    mockLogo = null;
    const r = await send.sendBackup();
    expect(r.result).toBe('failed');
    expect(r.message).toMatch(/logo/i);
    mockLogo = 'iVBORw0KGgo';
    expect((await send.sendBackup()).result).toBe('sent');
  });
});

// ---------- H7: only real counted-send entries count ----------
describe('43bn: a malformed counted-send record is repaired as exhausted', () => {
  it('blank numbers and impossible months are not counted', async () => {
    const sends = require('../sends') as typeof import('../sends');
    const month = sends.monthOf(new Date());
    expect(sends.isSentKey(`${month}:INV-0001`)).toBe(true);
    expect(sends.isSentKey(`${month}:`)).toBe(false);
    expect(sends.isSentKey(`${month}:  `)).toBe(false);
    expect(sends.isSentKey('2026-13:INV-0001')).toBe(false);
    mockSecrets.sent = JSON.stringify([`${month}:`, `${month}: `, `${month}:INV-0001`]);
    const { store } = app();
    await store.init();
    expect(store.getState().sent).toEqual([`${month}:!allowance-exhausted`, `${month}:INV-0001`]);
    expect(() => store.readBackupText(backupOf(store, [`${month}:`]))).toThrow(/counted invoices/);
  });
});

// ---------- H8: the paywall reads the month as it is now ----------
describe('H8: the used-up message goes when the month turns', () => {
  it('three November sends block at 23:59 and not at 00:01 on 1 December', () => {
    const { paywallTitle } = require('../sends') as typeof import('../sends');
    const sent = ['2026-11:INV-0001', '2026-11:INV-0002', '2026-11:INV-0003'];
    expect(paywallTitle(true, false, sent, new Date(2026, 10, 30, 23, 59)).usedUp).toBe(true);
    const after = paywallTitle(true, false, sent, new Date(2026, 11, 1, 0, 1));
    expect(after.usedUp).toBe(false);
    expect(after.title).not.toBe(paywallTitle(true, false, sent, new Date(2026, 10, 30, 23, 59)).title);
  });
});

// ---------- M1: the price is asked for again ----------
describe('M1: the paywall shows the price Apple has now', () => {
  it('a changed price replaces the old one; a failed ask clears it', async () => {
    const { u } = app();
    await u.startUnlock();
    expect(u._state().price).toBe('$4.99');
    mockKit.products = [{ id: SKU, displayPrice: '$5.99' }];
    await u.loadPrice();
    expect(u._state().price).toBe('$5.99');
    mockKit.products = 'throws';
    await u.loadPrice();
    expect(u._state()).toMatchObject({ price: null, product: 'failed' });
  });
});

// ---------- M2: a send whose new status could not be saved says so ----------
describe('M2: a shared PDF whose Sent status was not saved is reported as such', () => {
  it('returns sent, marked unsaved, with the plain message', async () => {
    const { store, send } = app();
    await store.init();
    const id = invoice(store);
    mockFullAfterShare = true;
    const r = await send.sendPdf(id);
    expect(r).toMatchObject({ result: 'sent', unsaved: true });
    expect(r.message).toBe(send.SENT_UNSAVED);
  });
});

// ---------- L1: a client left with only an address is named from its first real line ----------
describe('L1: the first non-blank address line names a nameless client', () => {
  it('a blank first line is skipped', async () => {
    const { store } = app();
    await store.init();
    const id = store.createClient();
    store.editClient(id, { address: '\n12 Main Street\nSpringfield' });
    store.leaveClient(id);
    expect(store.getState().data.clients.find(c => c.id === id)?.name).toBe('12 Main Street');
  });
});

// ---------- L2: no promise of one tap for a two-tap action ----------
describe('L2: the estimate-to-invoice copy matches the two taps it takes', () => {
  it('neither the empty Estimates screen nor the store listing says one tap', () => {
    const root = join(__dirname, '..', '..', '..');
    expect(readFileSync(join(root, 'src', 'app', 'index.tsx'), 'utf8')).not.toMatch(/one tap/i);
    expect(readFileSync(join(root, '..', 'store', 'listing.json'), 'utf8')).not.toMatch(/with one tap/i);
  });
});
