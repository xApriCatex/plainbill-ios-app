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
/** Keychain reads answer only after this long (a phone still busy at launch). */
let mockKeychainDelay = 0;
/** File reads of this name never answer. */
let mockStalledFile: string | null = null;
/** File reads of this name answer only after this long. */
let mockSlowFile: { name: string; ms: number } | null = null;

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
      if (mockStalledFile === this.name) return new Promise<string>(() => {});
      if (mockSlowFile?.name === this.name) await new Promise(r => setTimeout(r, mockSlowFile!.ms));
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
    if (mockKeychainDelay) await new Promise(r => setTimeout(r, mockKeychainDelay));
    if (mockKeychainBroken) throw new Error('keychain locked');
    return k in mockKeychain ? mockKeychain[k] : null;
  },
  setItemAsync: async (k: string, v: string) => {
    if (mockKeychainBroken) throw new Error('keychain locked');
    mockKeychain[k] = v;
  },
}));

/** What StoreKit does: says the account owns Unlimited, cannot be reached, or never answers. */
type StoreAnswer = 'owned' | 'offline' | 'hangs' | 'empty';
let mockStore: StoreAnswer = 'owned' as StoreAnswer;
/** Answers for the next ownership lookups, used before mockStore (an empty list once, say, then owned). */
let mockStoreNext: StoreAnswer[] = [];
const mockStoreNow = () => mockStoreNext.shift() ?? mockStore;
jest.mock('expo-iap', () => ({
  ErrorCode: { UserCancelled: 'user-cancelled', DeferredPayment: 'deferred-payment', Pending: 'pending' },
  initConnection: async () => mockStore !== 'offline',
  getAvailablePurchases: () => {
    const now = mockStoreNow();
    if (now === 'offline') return Promise.reject(new Error('no store'));
    return now === 'hangs' ? new Promise(() => {}) : Promise.resolve(now === 'owned' ? [{ productId: 'app.plainbill.unlimited' }] : []);
  },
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
  mockKeychainDelay = 0;
  mockStalledFile = null;
  mockSlowFile = null;
  mockStoreNext = [];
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

/** Opens the new code on the disk and keychain left behind. early: owned within the 3 s start-up read limit (plus
 *  slack), even when StoreKit never answers; sawFree: the paywall state ever showed on the way. */
async function newVersionOpens(store: StoreAnswer) {
  jest.resetModules();
  mockStore = store;
  const u = require('../unlock.native') as typeof import('../unlock.native');
  let sawFree = false;
  const started = u.startUnlock();
  for (let i = 0; i < 70 && !u.isUnlimited(); i++) {
    if (u._state().status === 'free') sawFree = true;
    await settle();
  }
  const early = u.isUnlimited();
  if (store !== 'hangs') await started;
  await settle();
  if (u._state().status === 'free') sawFree = true;
  return { early, now: u.isUnlimited(), state: u._state().status, sawFree };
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
    expect(r).toMatchObject({ early: true, now: true, state: 'owned', sawFree: false });
  });

  it.each(STORES)('1.0.2 stopped half way through saving the flag file, App Store %s', async store => {
    await buyerOn102(2, true);
    // The real 1.0.2 left the flag in its ".old" copy and the new one in ".tmp", with no main file.
    expect(mockDisk['unlimited.flag']).toBeUndefined();
    expect(mockDisk['unlimited.flag.old']).toMatch(/^1:\d+$/);
    const r = await newVersionOpens(store);
    expect(r).toMatchObject({ early: true, now: true, state: 'owned', sawFree: false });
  });

  it.each(STORES)('keychain locked on the first open after the update (flag file only), App Store %s', async store => {
    await buyerOn102(1);
    mockKeychainBroken = true;
    const r = await newVersionOpens(store);
    expect(r).toMatchObject({ early: true, now: true, state: 'owned', sawFree: false });
  });

  it.each(STORES)('flag file gone (keychain only), App Store %s', async store => {
    await buyerOn102(1);
    for (const k of Object.keys(mockDisk)) delete mockDisk[k];
    const r = await newVersionOpens(store);
    expect(r).toMatchObject({ early: true, now: true, state: 'owned', sawFree: false });
  });

  it.each(STORES)('the bare "1" that 1.0.0/1.0.1 kept in the keychain, App Store %s', async store => {
    mockKeychain.unlimited = '1';
    const r = await newVersionOpens(store);
    expect(r).toMatchObject({ early: true, now: true, state: 'owned', sawFree: false });
  });

  it.each(STORES)('only the ".old" flag copy left (no keychain, 1.0.2 stopped mid-save), App Store %s', async store => {
    await buyerOn102(2, true);
    delete mockKeychain.unlimited;
    expect(mockDisk['unlimited.flag.old']).toMatch(/^1:\d+$/);
    expect(mockDisk['unlimited.flag']).toBeUndefined();
    const r = await newVersionOpens(store);
    expect(r).toMatchObject({ early: true, now: true, state: 'owned', sawFree: false });
  });

  it('after the update the new version saves it again in a form the next version reads', async () => {
    await buyerOn102(1);
    const before = Math.max(Number(mockKeychain.unlimited.split(':')[1]), Number(mockDisk['unlimited.flag'].split(':')[1]));
    await settle(5);
    await newVersionOpens('owned');
    expect(mockKeychain.unlimited).toMatch(/^1:\d+$/);
    expect(mockDisk['unlimited.flag']).toMatch(/^1:\d+$/);
    // A fresh write landed (a newer stamp), not just the 1.0.2 bytes left alone.
    expect(Number(mockKeychain.unlimited.split(':')[1])).toBeGreaterThan(before);
    expect(Number(mockDisk['unlimited.flag'].split(':')[1])).toBeGreaterThan(before);
    const again = await newVersionOpens('offline');
    expect(again).toMatchObject({ early: true, now: true, state: 'owned', sawFree: false });
  });
});

describe('Codex 1.0.3 read: one empty StoreKit answer during a slow launch read never wipes a buyer', () => {
  beforeEach(wipe);

  async function slowLaunch(next: StoreAnswer[], after: StoreAnswer) {
    await buyerOn102(1);
    for (const k of Object.keys(mockDisk)) delete mockDisk[k]; // the keychain copy only, read slowly
    const paid = mockKeychain.unlimited;
    mockKeychainDelay = 3500; // past the 3 s start-up limit
    mockStoreNext = next;
    jest.resetModules();
    mockStore = after;
    const u = require('../unlock.native') as typeof import('../unlock.native');
    await u.startUnlock();
    await settle(4500); // the late keychain answer arrives and is acted on
    return { u, paid };
  }

  it('the store is asked again and its "owned" restores the unlock', async () => {
    const { u } = await slowLaunch(['empty'], 'owned');
    expect(u.isUnlimited()).toBe(true);
    expect(mockKeychain.unlimited).toMatch(/^1:/);
  });

  it('a store that cannot be asked again leaves the paid record in place', async () => {
    const { paid } = await slowLaunch(['empty'], 'offline');
    expect(mockKeychain.unlimited).toBe(paid);
    expect(mockDisk['unlimited.flag']).toBeUndefined();
    mockKeychainDelay = 0;
    expect(await newVersionOpens('offline')).toMatchObject({ now: true, state: 'owned' });
  });

  // 43gm (2026-12-17): the slow keychain then fails outright (locked), with no flag file. The waiting "not owned" is not
  // written: the unread keychain may hold the purchase, and a "0" there would outrank it at the next offline launch.
  it('a "not owned" waiting on a keychain read that then fails is not written over it', async () => {
    await buyerOn102(1);
    for (const k of Object.keys(mockDisk)) delete mockDisk[k];
    const paid = mockKeychain.unlimited;
    mockKeychainDelay = 3500;
    mockKeychainBroken = true;
    mockStoreNext = ['empty'];
    jest.resetModules();
    mockStore = 'empty';
    const u = require('../unlock.native') as typeof import('../unlock.native');
    await u.startUnlock();
    await settle(15000); // every retry of the locked keychain has given up (3 tries of 3.5 s)
    expect(u.isUnlimited()).toBe(false);
    expect(mockKeychain.unlimited).toBe(paid);
    expect(mockDisk['unlimited.flag']).toBeUndefined();
    mockKeychainDelay = 0;
    mockKeychainBroken = false;
    expect(await newVersionOpens('offline')).toMatchObject({ now: true, state: 'owned' });
  }, 45000);

  // Codex re-read 2 (2026-12-17): the keychain is locked and the paid flag file answers only after the 8 s wait. The
  // "not owned" shown meanwhile is never written over it; the store is asked again, and offline the payer stays unlocked.
  it('a paid flag file that answers after the wait, with the keychain locked, is checked again, never overwritten', async () => {
    await buyerOn102(1);
    await newVersionOpens('owned'); // a later 1.0.3 launch stamps both copies
    const paidFile = mockDisk['unlimited.flag'];
    const paidKey = mockKeychain.unlimited;
    expect(paidFile).toMatch(/^1:\d+$/);
    mockKeychainBroken = true;
    mockSlowFile = { name: 'unlimited.flag', ms: 12500 }; // after the 3 s start read and the 8 s wait
    mockStoreNext = ['empty', 'offline'];
    jest.resetModules();
    mockStore = 'empty';
    const u = require('../unlock.native') as typeof import('../unlock.native');
    await u.startUnlock();
    await settle(15000);
    expect(mockDisk['unlimited.flag']).toBe(paidFile);
    expect(mockKeychain.unlimited).toBe(paidKey);
    expect(u.isUnlimited()).toBe(true);
  }, 30000);

  // Codex re-read 3: the keychain's paid record answers late (after 3 s), the flag file later still (after the 8 s wait).
  // The recheck the keychain copy started gets no answer; the flag file's late answer must not write "0" over both copies.
  it('a paid keychain record late and a paid flag file later still: nothing writes "0" and the buyer keeps Unlimited', async () => {
    await buyerOn102(1);
    await newVersionOpens('owned'); // a later 1.0.3 launch stamps both copies
    const paidFile = mockDisk['unlimited.flag'];
    const paidKey = mockKeychain.unlimited;
    mockKeychainDelay = 3500;
    mockSlowFile = { name: 'unlimited.flag', ms: 12500 };
    mockStoreNext = ['empty', 'offline'];
    jest.resetModules();
    mockStore = 'empty';
    const u = require('../unlock.native') as typeof import('../unlock.native');
    await u.startUnlock();
    await settle(15000);
    expect(mockDisk['unlimited.flag']).toBe(paidFile);
    expect(mockKeychain.unlimited).toBe(paidKey);
    expect(u.isUnlimited()).toBe(true);
    mockKeychainDelay = 0;
    mockSlowFile = null;
    expect(await newVersionOpens('offline')).toMatchObject({ now: true, state: 'owned' });
  }, 40000);

  it('re-read: the keychain answering while the flag file never does still counts at the deadline', async () => {
    await buyerOn102(1);
    const paid = mockKeychain.unlimited;
    mockStalledFile = 'unlimited.flag';
    mockKeychainDelay = 3500;
    mockStoreNext = ['empty', 'offline'];
    jest.resetModules();
    mockStore = 'owned';
    const u = require('../unlock.native') as typeof import('../unlock.native');
    await u.startUnlock();
    await settle(9000); // past the 8 s wait for the stalled read
    expect(mockKeychain.unlimited).toBe(paid);
    // The store could not be asked again: the payer stays unlocked this session, as an offline launch would.
    expect(u.isUnlimited()).toBe(true);
  });

  it('re-read: offline, a paid keychain record that answers late counts while the flag file never answers', async () => {
    await buyerOn102(1);
    mockStalledFile = 'unlimited.flag';
    mockKeychainDelay = 3500;
    jest.resetModules();
    mockStore = 'offline';
    const u = require('../unlock.native') as typeof import('../unlock.native');
    await u.startUnlock();
    await settle(9000);
    expect(u.isUnlimited()).toBe(true);
  });

  it('re-read: a "not owned" waiting on a stalled read never overwrites a newer confirmed purchase', async () => {
    await buyerOn102(1);
    mockStalledFile = 'unlimited.flag';
    mockKeychainDelay = 20000; // the keychain read gives up at 6 s
    mockStoreNext = ['empty'];
    jest.resetModules();
    mockStore = 'owned';
    const u = require('../unlock.native') as typeof import('../unlock.native');
    await u.startUnlock();
    await u.refresh(); // back in the app: the store confirms the purchase
    expect(u.isUnlimited()).toBe(true);
    await settle(9000);
    expect(u.isUnlimited()).toBe(true);
    expect(mockKeychain.unlimited).toMatch(/^1:/);
  });

  it('a store that says "not owned" again is believed (a refund is still recorded)', async () => {
    const { u } = await slowLaunch(['empty'], 'empty');
    expect(u.isUnlimited()).toBe(false);
    expect(mockKeychain.unlimited).toMatch(/^0:/);
  });
});

describe('Codex 1.0.3 read: saved files', () => {
  beforeEach(wipe);
  const fs = require('fs') as typeof import('fs');
  const path = require('path') as typeof import('path');
  const book = fs.readFileSync(path.join(__dirname, 'fixtures', 'saved-v1.0.1.json'), 'utf8');

  it('a damaged main book opens the earlier copy with a notice, never silently', async () => {
    mockDisk['plainbill.json'] = book.slice(0, book.trimEnd().length - 1); // missing its final brace
    mockDisk['plainbill.json.old'] = book;
    jest.resetModules();
    jest.doMock('../files', () => ({
      saveLogo: async () => 'logo.png', deleteLogo: () => {}, clearOldLogos: () => {}, clearOldShares: () => {},
      logoDataUri: async () => null, logoBase64: async () => null, cacheText: async (n: string) => n,
    }));
    const store = require('../store') as typeof import('../store');
    await store.init();
    for (let i = 0; i < 40 && !store.getState().ready; i++) await settle();
    expect(store.getState().loadFailed).toBe(false);
    expect(store.getState().data.docs.length).toBe(JSON.parse(book).docs.length);
    expect(store.getState().olderCopy).toBe(true);
    expect(Object.keys(mockDisk).some(k => /^plainbill\.json\.damaged-\d+$/.test(k))).toBe(true);
    // Re-read: stopped before the notice was read, the next launch (main file now gone) still shows it.
    jest.resetModules();
    const again = require('../store') as typeof import('../store');
    await again.init();
    for (let i = 0; i < 40 && !again.getState().ready; i++) await settle();
    expect(again.getState().olderCopy).toBe(true);
    again.dismissOlderCopy();
    expect(again.getState().olderCopy).toBe(false);
    expect(mockDisk['plainbill.json.older-opened']).toBeUndefined();
    jest.resetModules();
    const third = require('../store') as typeof import('../store');
    await third.init();
    for (let i = 0; i < 40 && !third.getState().ready; i++) await settle();
    expect(third.getState().olderCopy).toBe(false);
    jest.dontMock('../files');
  });

  it('a missing main file falls back to the earlier copy quietly (a save stopped half way)', async () => {
    mockDisk['plainbill.json.old'] = book;
    jest.resetModules();
    const storage = require('../storage.native') as typeof import('../storage.native');
    expect(await storage.readText('plainbill.json', () => true)).toBe(book);
    expect(storage.tookOlderCopy('plainbill.json')).toBe(false);
  });

  it('re-read: a kept damaged copy whose read never answers cannot hold a save forever', async () => {
    jest.resetModules();
    const storage = require('../storage.native') as typeof import('../storage.native');
    mockDisk['notes.json'] = '{"a":1}';
    mockDisk['notes.json.swap'] = 'not json';
    mockDisk['notes.json.swap.damaged-0'] = 'older damage';
    mockStalledFile = 'notes.json.swap.damaged-0';
    const t0 = Date.now();
    await storage.writeText('notes.json', '{"a":2}', raw => raw.startsWith('{'));
    expect(Date.now() - t0).toBeLessThan(20000);
    expect(mockDisk['notes.json']).toBe('{"a":2}');
    expect(mockDisk['notes.json.swap.damaged-0']).toBe('older damage');
    expect(mockDisk['notes.json.swap.damaged-1']).toBe('not json');
  });

  it('a spare copy whose read never answers cannot hold a save forever', async () => {
    jest.resetModules();
    const storage = require('../storage.native') as typeof import('../storage.native');
    mockDisk['notes.json'] = '{"a":1}';
    mockDisk['notes.json.old'] = '{"a":0}';
    mockStalledFile = 'notes.json.old';
    const t0 = Date.now();
    await storage.writeText('notes.json', '{"a":2}', raw => raw.startsWith('{'));
    expect(Date.now() - t0).toBeLessThan(15000);
    expect(mockDisk['notes.json']).toBe('{"a":2}');
  });
});

