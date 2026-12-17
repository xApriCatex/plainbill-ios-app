/// <reference types="jest" />
/* eslint-disable @typescript-eslint/no-require-imports */
// Upgrade proof for a paying customer (APP-CHECKLIST 43ez; brief app-pipeline-update-all 2026-12-17): someone who bought
// Unlimited on the live 1.0.2 (build 4) must still have it the first time the new version opens, also offline and
// while the App Store is slow. The saved state is made by the real 1.0.2 code itself (fixtures/v1.0.2 is
// `git show 8057814:src/lib/{storage.native,unlock.native,unlock-common}.ts`, unchanged), running against a fake
// phone disk and keychain; the new code then opens that same disk and keychain. Also covers the bare "1" the
// 1.0.0/1.0.1 builds kept in the keychain only, and 1.0.2 stopped half way through a save.

const mockDisk: Record<string, string> = {};
const mockKeychain: Record<string, string> = {};
/** A move to this name fails as if the phone was switched off at that moment. */
let mockKillOnMoveTo: string | null = null;
let mockKeychainBroken = false;

jest.mock('expo-file-system', () => {
  class File {
    name: string;
    constructor(_dir: unknown, name: string) {
      this.name = name;
    }
    get exists() {
      return this.name in mockDisk;
    }
    async text() {
      if (!(this.name in mockDisk)) throw new Error(`no such file ${this.name}`);
      return mockDisk[this.name];
    }
    create() {
      mockDisk[this.name] = '';
    }
    async write(t: string) {
      mockDisk[this.name] = t;
    }
    delete() {
      delete mockDisk[this.name];
    }
    async move(dest: File) {
      if (mockKillOnMoveTo === dest.name) throw new Error('phone switched off');
      mockDisk[dest.name] = mockDisk[this.name];
      delete mockDisk[this.name];
      this.name = dest.name;
    }
  }
  class Directory {
    list() {
      return Object.keys(mockDisk).map(n => new File(null, n));
    }
  }
  return { File, Directory, Paths: { document: {} } };
});

jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => {
    if (mockKeychainBroken) throw new Error('keychain locked');
    return k in mockKeychain ? mockKeychain[k] : null;
  },
  setItemAsync: async (k: string, v: string) => {
    if (mockKeychainBroken) throw new Error('keychain locked');
    mockKeychain[k] = v;
  },
}));

/** What StoreKit does: says the account owns Unlimited, cannot be reached, or never answers. */
let mockStore: 'owned' | 'offline' | 'hangs' = 'owned';
jest.mock('expo-iap', () => ({
  ErrorCode: { UserCancelled: 'user-cancelled', DeferredPayment: 'deferred-payment', Pending: 'pending' },
  initConnection: async () => mockStore !== 'offline',
  getAvailablePurchases: () =>
    mockStore === 'hangs' ? new Promise(() => {}) : Promise.resolve(mockStore === 'owned' ? [{ productId: 'app.plainbill.unlimited' }] : []),
  finishTransaction: async () => {},
  restorePurchases: async () => {},
  fetchProducts: () => (mockStore === 'hangs' ? new Promise(() => {}) : Promise.resolve([{ id: 'app.plainbill.unlimited', displayPrice: '$4.99' }])),
  requestPurchase: async () => {},
  purchaseUpdatedListener: () => ({ remove() {} }),
  purchaseErrorListener: () => ({ remove() {} }),
}), { virtual: true });

// The new code's storage is the real phone module (not the browser one).
jest.mock('../storage', () => jest.requireActual('../storage.native'));

jest.setTimeout(30000);
const settle = (ms = 50) => new Promise(r => setTimeout(r, ms));

function wipe() {
  for (const k of Object.keys(mockDisk)) delete mockDisk[k];
  for (const k of Object.keys(mockKeychain)) delete mockKeychain[k];
  mockKillOnMoveTo = null;
  mockKeychainBroken = false;
}

/** Runs the live 1.0.2 code on a phone where the App Store says Unlimited is owned (the buyer's phone). */
async function buyerOn102(extraChecks = 0, killOnLastSave = false) {
  jest.resetModules();
  mockStore = 'owned';
  const old = require('./fixtures/v1.0.2/unlock.native') as typeof import('./fixtures/v1.0.2/unlock.native');
  await old.startUnlock();
  await settle();
  expect(old.isUnlimited()).toBe(true);
  for (let i = 0; i < extraChecks; i++) {
    if (killOnLastSave && i === extraChecks - 1) mockKillOnMoveTo = 'unlimited.flag';
    await old.refresh();
    await settle();
  }
  mockKillOnMoveTo = null;
}

/** Opens the new code on the disk and keychain left behind; true when Unlimited shows as owned. */
async function newVersionOpens(store: typeof mockStore) {
  jest.resetModules();
  mockStore = store;
  const u = require('../unlock.native') as typeof import('../unlock.native');
  const started = u.startUnlock();
  // Owned must show within the start-up read limit (3 s) even when StoreKit never answers.
  for (let i = 0; i < 80 && !u.isUnlimited(); i++) await settle();
  const early = u.isUnlimited();
  if (store !== 'hangs') await started;
  await settle();
  return { early, now: u.isUnlimited(), state: u._state().status };
}

const STORES = ['owned', 'offline', 'hangs'] as const;

describe('a 1.0.2 buyer keeps Unlimited after updating', () => {
  beforeEach(wipe);

  it('1.0.2 saved what the new version reads (keychain and flag file, stamped "1:<time>")', async () => {
    await buyerOn102();
    expect(mockKeychain.unlimited).toMatch(/^1:\d+$/);
    expect(mockDisk['unlimited.flag']).toMatch(/^1:\d+$/);
  });

  it.each(STORES)('clean 1.0.2 save, App Store %s', async store => {
    await buyerOn102(2);
    const r = await newVersionOpens(store);
    expect(r).toMatchObject({ early: true, now: true, state: 'owned' });
  });

  it.each(STORES)('1.0.2 stopped half way through saving the flag file, App Store %s', async store => {
    await buyerOn102(2, true);
    // The real 1.0.2 left the flag in its ".old" copy and the new one in ".tmp", with no main file.
    expect(mockDisk['unlimited.flag']).toBeUndefined();
    expect(mockDisk['unlimited.flag.old']).toMatch(/^1:\d+$/);
    const r = await newVersionOpens(store);
    expect(r).toMatchObject({ early: true, now: true, state: 'owned' });
  });

  it.each(STORES)('keychain locked on the first open after the update (flag file only), App Store %s', async store => {
    await buyerOn102(1);
    mockKeychainBroken = true;
    const r = await newVersionOpens(store);
    expect(r).toMatchObject({ early: true, now: true, state: 'owned' });
  });

  it.each(STORES)('flag file gone (keychain only), App Store %s', async store => {
    await buyerOn102(1);
    for (const k of Object.keys(mockDisk)) delete mockDisk[k];
    const r = await newVersionOpens(store);
    expect(r).toMatchObject({ early: true, now: true, state: 'owned' });
  });

  it.each(STORES)('the bare "1" that 1.0.0/1.0.1 kept in the keychain, App Store %s', async store => {
    mockKeychain.unlimited = '1';
    const r = await newVersionOpens(store);
    expect(r).toMatchObject({ early: true, now: true, state: 'owned' });
  });

  it('after the update the new version saves it again in a form the next version reads', async () => {
    await buyerOn102(1);
    await newVersionOpens('owned');
    expect(mockKeychain.unlimited).toMatch(/^1:\d+$/);
    expect(mockDisk['unlimited.flag']).toMatch(/^1:\d+$/);
    const again = await newVersionOpens('offline');
    expect(again).toMatchObject({ early: true, now: true, state: 'owned' });
  });
});
