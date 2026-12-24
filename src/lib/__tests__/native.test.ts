/// <reference types="jest" />
/* eslint-disable @typescript-eslint/no-require-imports */
// The phone-only parts the web preview fakes: the App Store purchase, the keychain and the two-step file save.

// Each test re-loads the app code (fresh module state), which is slow on a busy PC.
jest.setTimeout(30000);

// ---------- shared fakes ----------
const mockSecrets: Record<string, string> = {};
let mockSecretReads: 'ok' | 'broken' = 'ok';
let mockSecretWrites: 'ok' | 'broken' = 'ok';
const mockFiles: Record<string, string> = {};
let mockWriteFails = false;
/** When set, that many more file writes succeed and every later one fails (a phone filling up mid-way). */
let mockWritesLeft: number | null = null;
let mockReadFails = false;

/** When set, every keychain read waits on it; a file of this name never answers. */
let mockSecretGate: Promise<string | null> | null = null;
let mockHangFile: string | null = null;
let mockWriteGate: Promise<void> | null = null;
let mockArchiveGate: Promise<void> | null = null;
let mockDeleteLogoFails = false;
let mockAside: string[] = [];
const mockLogosDeleted: (string | null)[] = [];
/** When set, the flag file answers this after the given wait. */
let mockLateFile: { text: string; ms: number } | null = null;
jest.mock('../storage', () => ({
  readText: async (n: string) => {
    if (mockHangFile === n) return new Promise<never>(() => {});
    if (mockLateFile && n === 'unlimited.flag') {
      const { text, ms } = mockLateFile;
      return new Promise<string>(r => setTimeout(() => r(text), ms));
    }
    if (mockReadFails) throw new Error('busy');
    return n in mockFiles ? mockFiles[n] : null;
  },
  writeText: async (n: string, t: string) => {
    if (n === 'plainbill.damaged.json' && mockArchiveGate) await mockArchiveGate;
    if (mockWriteGate) await mockWriteGate;
    if (mockWriteFails) throw new Error('full');
    if (mockWritesLeft !== null && mockWritesLeft-- <= 0) throw new Error('full');
    mockFiles[n] = t;
  },
  readAside: async () => mockAside,
  readSecret: async (k: string) => (mockSecretGate ? mockSecretGate : mockSecretReads === 'broken' ? undefined : (mockSecrets[k] ?? null)),
  writeSecret: async (k: string, v: string) => {
    if (mockSecretWrites === 'broken') return false;
    mockSecrets[k] = v;
    return true;
  },
}));
jest.mock('../files', () => ({
  saveLogo: async (_b: string, ext: string) => {
    if (mockLogoGate) await mockLogoGate;
    return `logo.${ext}`;
  },
  deleteLogo: (n: string | null) => {
    if (mockDeleteLogoFails) throw new Error('logo is busy');
    mockLogosDeleted.push(n);
  },
  logoDataUri: async () => null,
  logoBase64: async () => null,
  cacheText: (n: string) => n,
  clearOldShares: () => {},
  clearOldLogos: (keep: string[]) => mockLogoSweeps.push(keep),
}));
const mockLogoSweeps: string[][] = [];
let mockShared = true;
let mockFullAfterShare = false;
let mockShares = 0;
let mockShareGate: Promise<void> | null = null;
let mockPdfGate: Promise<void> | null = null;
let mockLogoGate: Promise<void> | null = null;
jest.mock('../share', () => ({
  pdfFile: async () => {
    if (mockPdfGate) await mockPdfGate;
    return 'file.pdf';
  },
  shareFile: async () => {
    mockShares++;
    if (mockShareGate) await mockShareGate;
    if (mockFullAfterShare) mockWriteFails = true;
    return mockShared;
  },
}));
jest.mock('expo-localization', () => ({ getLocales: () => [{ languageTag: 'en-US' }] }));

function clear(o: Record<string, string>) {
  for (const k of Object.keys(o)) delete o[k];
}
const tick = () => new Promise(r => setTimeout(r, 0));

describe('43bn/43dk/43dv: book and allowance recovery', () => {
  it('43dp: a PDF made before a restore cannot share the old book after that restore', async () => {
    mockSecretReads = 'ok';
    const store = freshStore();
    await store.init();
    const id = store.createDoc('INV');
    const item = store.getState().data.items.find(i => i.docId === id)!;
    store.editItem(item.id, { description: 'Old book', unitCents: 100 });
    await store.flush();
    let release!: () => void;
    mockPdfGate = new Promise<void>(r => (release = r));
    try {
      const send = require('../send') as typeof import('../send');
      const work = send.sendPdf(id);
      await tick();
      await store.restore({ data: store.getState().data, logo: null, sent: [], summary: '', note: null });
      release();
      expect((await work).result).toBe('failed');
      expect(mockShares).toBe(0);
    } finally {
      release();
      mockPdfGate = null;
    }
  });

  it('43dp: a restore waiting for its logo cannot replace a more recent edit', async () => {
    const store = freshStore();
    await store.init();
    let release!: () => void;
    mockLogoGate = new Promise<void>(r => (release = r));
    try {
      const work = store.restore({ data: store.getState().data, logo: 'a', sent: [], summary: '', note: null });
      const result = work.catch(() => 'stale');
      store.editBusiness({ name: 'A more recent change' });
      release();
      expect(await result).toBe('stale');
      expect(store.getState().data.business.name).toBe('A more recent change');
      await store.flush(); // its save comes 250 ms later, on a busy PC in the middle of another test's book
    } finally {
      release();
      mockLogoGate = null;
    }
  });

  it('Codex 1.0.3: a restore that landed while a newer edit cannot be written back says the changes are not saved yet', async () => {
    const store = freshStore();
    await store.init();
    store.editBusiness({ name: 'Before the restore' });
    await store.flush();
    let release!: () => void;
    mockWriteGate = new Promise<void>(r => (release = r));
    try {
      const backup = { ...store.getState().data, business: { ...store.getState().data.business, name: 'From the backup' } };
      const work = store.restore({ data: backup, logo: null, sent: [], summary: '', note: null });
      const result = work.then(() => 'restored', (e: Error) => e.message);
      await tick();
      store.editBusiness({ name: 'Edited during the restore' });
      mockWritesLeft = 1; // the restore's own write lands; writing the newer edit back over it fails
      release();
      expect(await result).toBe(store.RESTORE_CHANGES_UNSAVED);
      expect(store.getState().saveFailed).toBe(true);
      expect(store.getState().data.business.name).toBe('Edited during the restore');
    } finally {
      release();
      mockWriteGate = null;
      mockWritesLeft = null;
    }
  });

  it('43di/43dp: a failed restore write leaves the live book and intervening edits intact', async () => {
    const store = freshStore();
    await store.init();
    const oldId = store.createDoc('INV');
    await store.flush();
    const replacement = { ...store.getState().data, docs: [], items: [] };
    let refuse!: (error: Error) => void;
    mockWriteGate = new Promise<void>((_r, reject) => (refuse = reject));
    try {
      const work = store.restore({ data: replacement, logo: null, sent: [], summary: '', note: null }).catch(() => 'failed');
      await tick();
      store.editBusiness({ name: 'Typed while saving the restore' });
      mockWriteGate = null;
      refuse(new Error('disk full'));
      expect(await work).toBe('failed');
      expect(store.getState().data.docs.some(d => d.id === oldId)).toBe(true);
      expect(store.getState().data.business.name).toBe('Typed while saving the restore');
      await store.flush();
      expect(JSON.parse(mockFiles['plainbill.json']).business.name).toBe('Typed while saving the restore');
    } finally {
      mockWriteGate = null;
    }
  });
  it('43dy: an archive that hangs shows healthy records, opens locked, and can be retried', async () => {
    const store = freshStore();
    jest.useFakeTimers();
    let land!: () => void;
    mockArchiveGate = new Promise<void>(r => (land = r));
    mockFiles['plainbill.json'] = JSON.stringify({ v: 1, business: { name: 'Recoverable' }, clients: [], docs: [], items: [] });
    try {
      void store.init();
      await jest.advanceTimersByTimeAsync(store.START_READ_MS + 100);
      expect(store.getState()).toMatchObject({ ready: true, loadFailed: true, data: { business: { name: 'Recoverable' } } });
      land();
      mockArchiveGate = null;
      expect(await store.retryLoad()).toBe(true);
    } finally {
      land();
      mockArchiveGate = null;
      jest.useRealTimers();
    }
  });

  it('43dy: a timed-out archive reopens saving once that same write lands', async () => {
    const store = freshStore();
    jest.useFakeTimers();
    let land!: () => void;
    mockArchiveGate = new Promise<void>(r => (land = r));
    mockFiles['plainbill.json'] = JSON.stringify({ v: 1, business: { name: 'Recoverable' }, clients: [], docs: [], items: [] });
    try {
      void store.init();
      await jest.advanceTimersByTimeAsync(store.START_READ_MS + 100);
      expect(store.getState().loadFailed).toBe(true);
      land();
      await jest.advanceTimersByTimeAsync(0);
      expect(store.getState().loadFailed).toBe(false);
    } finally {
      land();
      mockArchiveGate = null;
      jest.useRealTimers();
    }
  });

  it('43dj: Try again during a failing recovery runs after that failure', async () => {
    const store = freshStore();
    mockFiles['plainbill.json'] = JSON.stringify({ v: 1, business: { name: 'Recoverable' }, clients: [], docs: [], items: [] });
    mockReadFails = true;
    try {
      await store.init();
      mockReadFails = false;
      let refuse!: (error: Error) => void;
      mockArchiveGate = new Promise<void>((_r, reject) => (refuse = reject));
      const first = store.retryLoad();
      await tick();
      const retry = store.retryLoad();
      mockArchiveGate = null;
      refuse(new Error('first archive failed'));
      expect(await Promise.all([first, retry])).toEqual([true, true]);
      expect(store.getState()).toMatchObject({ loadFailed: false, data: { business: { name: 'Recoverable' } } });
    } finally {
      mockReadFails = false;
      mockArchiveGate = null;
    }
  });

  it('43dz: a failed removal of a replaced logo is shown and retried', async () => {
    const store = freshStore();
    await store.setLogo('base64');
    mockDeleteLogoFails = true;
    try {
      await store.setLogo(null);
      expect(store.getState()).toMatchObject({ cleanupFailed: true, data: { business: { logo: null } } });
    } finally {
      mockDeleteLogoFails = false;
    }
    await store.retrySave();
    expect(store.getState().cleanupFailed).toBe(false);
  });

  it('43bn: a damaged send list inside the book uses up the month even when the keychain is fine', async () => {
    const store = freshStore();
    mockSecretReads = 'ok';
    mockSecretWrites = 'ok';
    const sent = ['2026-10:INV-0001', 7];
    mockFiles['plainbill.json'] = JSON.stringify({ v: 1, business: require('../model').emptyBusiness(), docs: [], items: [], clients: [], sent });
    await store.init();
    expect(store.canSend('INV-9999', false)).toBe(false);
    expect(store.canSend('INV-0001', false)).toBe(true);
  });

  it('43bn: an unread allowance blocks a free send, never a paid one', async () => {
    const store = freshStore();
    mockSecretReads = 'broken';
    try {
      await store.init();
      expect(store.canSend('INV-0001', false)).toBe(false);
      expect(store.canSend('INV-0001', true)).toBe(true);
    } finally {
      mockSecretReads = 'ok';
    }
  });

  it('43dp: a restore prepared on an older book is refused, and that book kept', async () => {
    const store = freshStore();
    await store.init();
    let release!: () => void;
    mockLogoGate = new Promise<void>(r => (release = r));
    try {
      const replacement = { ...store.getState().data, docs: [], items: [] };
      const work = store.restore({ data: replacement, logo: 'iVBORw0KGgo', sent: [], summary: '', note: null });
      const answer = expect(work).rejects.toThrow(/changed while/);
      const id = store.createDoc('INV');
      mockLogoGate = null;
      release();
      await answer;
      expect(store.getState().data.docs.some(d => d.id === id)).toBe(true);
    } finally {
      mockLogoGate = null;
      release();
    }
  });

  it('43dp: a second restore while one is landing is refused', async () => {
    const store = freshStore();
    await store.init();
    let release!: () => void;
    mockWriteGate = new Promise<void>(r => (release = r));
    const contents = { data: store.getState().data, logo: null, sent: [], summary: '', note: null };
    try {
      const first = store.restore(contents);
      await tick();
      await expect(store.restore(contents)).rejects.toThrow(/already being restored/);
      mockWriteGate = null;
      release();
      await first;
    } finally {
      mockWriteGate = null;
      release();
    }
  });

  it('43bo: a count whose book save has not landed never reaches the keychain', async () => {
    const store = freshStore();
    mockSecretReads = 'ok';
    mockSecretWrites = 'ok';
    delete mockSecrets.sent;
    delete mockFiles['plainbill.json'];
    await store.init();
    delete mockSecrets.sent;
    mockWriteFails = true;
    try {
      const key = store.noteSend('INV-0001');
      expect(key).toBeTruthy();
      await store.reloadSentIfNeeded();
      expect(mockSecrets.sent ?? '[]').toBe('[]');
      await store.flush();
      await store.reloadSentIfNeeded();
      expect(mockSecrets.sent ?? '[]').toBe('[]'); // the save failed: the keychain must not charge it
    } finally {
      mockWriteFails = false;
    }
    await store.flush();
    await store.reloadSentIfNeeded();
    expect(JSON.parse(mockSecrets.sent)).toHaveLength(1);
  });

  it('43bo: a count already saved in the book cannot be taken back by a late failure', async () => {
    const store = freshStore();
    mockSecretReads = 'ok';
    delete mockSecrets.sent;
    delete mockFiles['plainbill.json'];
    await store.init();
    const key = store.noteSend('INV-0001')!;
    await store.flush();
    store.forgetSend(key);
    expect(store.getState().sent).toContain(key);
  });

  it('countSend leaves the keychain alone while the book could not be saved', async () => {
    const store = freshStore();
    mockSecretReads = 'ok';
    mockSecretWrites = 'ok';
    await store.init();
    // Something already unsaved, so only the book's own failure holds the keychain back.
    delete mockSecrets.sent;
    mockWriteFails = true;
    try {
      await store.countSend('INV-0002');
      expect(mockSecrets.sent).toBeUndefined();
    } finally {
      mockWriteFails = false;
    }
  });

  it('43dv: a field set back to blank under the warning still wins over the loaded book', async () => {
    const store = freshStore();
    mockFiles['plainbill.json'] = JSON.stringify({ v: 1, business: { ...require('../model').emptyBusiness(), name: 'On file', note: 'Old' }, clients: [], docs: [], items: [] });
    mockReadFails = true;
    try {
      await store.init();
      const blank = store.getState().data.business.name;
      store.editBusiness({ name: 'typed' });
      store.editBusiness({ name: blank });
      mockReadFails = false;
      expect(await store.retryLoad()).toBe(true);
      expect(store.getState().data.business.name).toBe(blank);
    } finally {
      mockReadFails = false;
    }
  });

  it('43dz: Try again on an old logo never removes the one the saved book still names', async () => {
    const store = freshStore();
    await store.init();
    await store.setLogo('a', 'png'); // logo.png is on disk
    mockDeleteLogoFails = true;
    await store.setLogo('b', 'jpg'); // logo.png could not be removed
    mockDeleteLogoFails = false;
    expect(store.getState().cleanupFailed).toBe(true);
    let release!: () => void;
    mockWriteGate = new Promise<void>(r => (release = r));
    mockLogosDeleted.length = 0;
    const removal = store.setLogo(null);
    await tick();
    const retry = store.retrySave();
    await tick();
    expect(mockLogosDeleted).toEqual([]); // the save that stops naming logo.jpg has not landed
    mockWriteGate = null;
    release();
    await Promise.all([removal, retry]);
    expect(mockLogosDeleted).toEqual(expect.arrayContaining(['logo.png', 'logo.jpg']));
  });

  it('43dz: a logo picked too late that cannot be removed is queued, never an error', async () => {
    const store = freshStore();
    await store.init();
    let release!: () => void;
    mockLogoGate = new Promise<void>(r => (release = r));
    const late = store.setLogo('a', 'png');
    mockLogoGate = null;
    await store.setLogo('b', 'jpg');
    mockDeleteLogoFails = true;
    try {
      release();
      expect(await late).toBe(false);
      expect(store.getState().cleanupFailed).toBe(true);
    } finally {
      mockDeleteLogoFails = false;
    }
  });

  it('43bn: one invoice under two months (version 1.0 counted a resend again) is not damage', async () => {
    const store = freshStore();
    mockSecretReads = 'ok';
    mockSecretWrites = 'ok';
    mockSecrets.sent = '["2026-10:INV-0001","2026-11:INV-0001"]';
    await store.init();
    expect(store.canSend('INV-9999', false)).toBe(true);
    expect(store.getState().sent).toEqual(['2026-10:INV-0001']);
  });

  it.each(['', '[', '["2026-13:INV-0001"]', '["2026-10:INV-0001",2.5]'])(
    'repairs a present damaged allowance %p and uses up only the current month',
    async raw => {
      const store = freshStore();
      mockSecretReads = 'ok';
      mockSecretWrites = 'ok';
      mockSecrets.sent = raw;
      await store.init();
      expect(store.canSend('INV-9999', false)).toBe(false);
      expect(store.canSend('INV-9999', true)).toBe(true);
      expect(mockSecrets.sent).not.toBe(raw);
      expect(JSON.parse(mockFiles['plainbill.json']).sent).toEqual(JSON.parse(mockSecrets.sent));
      const nextMonth = new Date();
      nextMonth.setDate(1);
      nextMonth.setMonth(nextMonth.getMonth() + 1);
      expect(store.canSend('INV-9999', false, nextMonth)).toBe(true);
    },
  );

  it('merges what was typed under the warning into the book when a read succeeds', async () => {
    let store = freshStore();
    store.editBusiness({ name: 'Saved name', phone: '555-0100' });
    await store.flush();
    const raw = mockFiles['plainbill.json'];
    store = freshStore();
    mockFiles['plainbill.json'] = raw;
    mockReadFails = true;
    try {
      await store.init();
      store.editBusiness({ name: 'Edited while locked' });
      mockReadFails = false;
      expect(await store.retryLoad()).toBe(true);
      expect(store.getState().data.business).toMatchObject({ name: 'Edited while locked', phone: '555-0100' });
      await store.flush();
      expect(JSON.parse(mockFiles['plainbill.json']).business.name).toBe('Edited while locked');
    } finally {
      mockReadFails = false;
    }
  });

  it('shows a warning timed from the oldest owed edit across queued writes', async () => {
    const store = freshStore();
    jest.useFakeTimers();
    let release!: () => void;
    mockWriteGate = new Promise<void>(r => (release = r));
    try {
      store.editBusiness({ name: 'First' });
      await jest.advanceTimersByTimeAsync(2000);
      store.editBusiness({ name: 'Second' });
      await jest.advanceTimersByTimeAsync(1010);
      expect(store.getState()).toMatchObject({ saveWaiting: true, saveFailed: false });
      release();
      await store.flush();
      expect(store.getState()).toMatchObject({ saveWaiting: false, saveFailed: false });
      expect(JSON.parse(mockFiles['plainbill.json']).business.name).toBe('Second');
    } finally {
      release();
      mockWriteGate = null;
      jest.useRealTimers();
    }
  });
});

// ---------- the App Store purchase ----------
type Kit = {
  owned: boolean | 'throws' | 'hang';
  connects: boolean | 'throws';
  /** What requestPurchase throws, if anything; what fetchProducts answers (default: the real product). */
  buyThrows?: { code?: string; message?: string };
  products?: 'throws' | { id: string; displayPrice: string }[];
  /** Products the account owns (default: Unlimited when owned is true). */
  ownedIds?: string[];
  history?: { productId: string; id: string; revocationDateIOS?: number }[];
  request?: Promise<void>;
  n?: { init: number; asked: unknown[]; fetch: number };
  restoreThrows: boolean;
  onPurchase?: (p: { productId: string }) => void;
  onError?: (e: { code: string; message?: string }) => void;
  release?: (found?: { productId: string }[]) => void;
  /** Every call the app made into StoreKit, so a test can prove the native call really happened (rule 42b). */
  calls: [string, unknown?][];
  /** The store module refuses its second listener (native half missing) until set back to false. */
  errorListenerThrows?: boolean;
  /** Purchase listeners currently registered with the store. */
  purchaseListeners?: number;
};
const kit: Kit = { owned: false, connects: true, restoreThrows: false, calls: [] };
jest.mock('expo-iap', () => ({
  ErrorCode: { UserCancelled: 'user-cancelled', DeferredPayment: 'deferred-payment', Pending: 'pending' },
  initConnection: async () => {
    if (kit.n) kit.n.init++;
    if (kit.connects === 'throws') throw new Error('no store');
    return kit.connects;
  },
  getAvailablePurchases: (a: unknown) => {
    kit.n?.asked.push(a);
    if (!(a as { onlyIncludeActiveItemsIOS: boolean }).onlyIncludeActiveItemsIOS) return Promise.resolve(kit.history ?? []);
    if (kit.ownedIds) return Promise.resolve(kit.ownedIds.map(productId => ({ productId })));
    if (kit.owned === 'throws') return Promise.reject(new Error('no store'));
    if (kit.owned === 'hang') return new Promise(r => (kit.release = found => r(found ?? [])));
    return Promise.resolve(kit.owned ? [{ productId: 'app.plainbill.unlimited' }] : []);
  },
  finishTransaction: async (a: unknown) => {
    kit.calls.push(['finishTransaction', a]);
  },
  restorePurchases: async () => {
    kit.calls.push(['restorePurchases']);
    if (kit.restoreThrows) throw new Error('sync failed');
  },
  fetchProducts: async () => {
    if (kit.n) kit.n.fetch++;
    if (kit.products === 'throws') throw new Error('no store');
    return kit.products ?? [{ id: 'app.plainbill.unlimited', displayPrice: '$4.99' }];
  },
  requestPurchase: async (a: unknown) => {
    kit.calls.push(['requestPurchase', a]);
    if (kit.request) return kit.request;
    if (kit.buyThrows) throw kit.buyThrows;
  },
  purchaseUpdatedListener: (f: Kit['onPurchase']) => {
    kit.onPurchase = f;
    kit.purchaseListeners = (kit.purchaseListeners ?? 0) + 1;
    return { remove: () => void (kit.purchaseListeners = (kit.purchaseListeners ?? 1) - 1) };
  },
  purchaseErrorListener: (f: Kit['onError']) => {
    if (kit.errorListenerThrows) throw new Error('native module missing');
    kit.onError = f;
    return { remove() {} };
  },
}), { virtual: true });

function freshUnlock(cached: string | null = null) {
  jest.resetModules();
  clear(mockSecrets);
  delete mockFiles['unlimited.flag'];
  mockSecretReads = 'ok';
  mockSecretWrites = 'ok';
  if (cached !== null) mockSecrets.unlimited = cached;
  Object.assign(kit, {
    owned: false, connects: true, restoreThrows: false, onPurchase: undefined, onError: undefined, calls: [],
    history: undefined, request: undefined, buyThrows: undefined, products: undefined, ownedIds: undefined, n: { init: 0, asked: [], fetch: 0 },
    errorListenerThrows: false, purchaseListeners: 0,
  });
  const SKU = require('../unlock-common').SKU as string;
  const u = require('../unlock.native') as typeof import('../unlock.native');
  return { u, SKU, status: () => (u.isUnlimited() ? 'owned' : 'free') };
}

const mockConfirm = jest.fn(async (_title: string, _message: string) => true);
jest.mock('../../ui/ask', () => ({ confirm: mockConfirm }));

describe('December rules', () => {
  it('43hi: approval survives leaving the screen and an empty check until synced Restore', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    await u.buy();
    kit.onError!({ code: 'pending' });
    u.clearError();
    await u.refresh();
    await u.buy();
    expect(u._state()).toMatchObject({ busy: false, error: expect.stringMatching(/approval/) });
    expect(kit.calls.filter(([n]) => n === 'requestPurchase')).toHaveLength(1);
    kit.restoreThrows = true;
    await u.restore();
    expect(u._state().error).toMatch(/approval/);
    kit.restoreThrows = false;
    expect(await u.restore()).toBe('none');
    expect(u._state().error).toBeNull();
  });

  it('43hm: errors and pending never release Restore', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    const restore = u.restore();
    kit.onError!({ code: 'network' });
    expect(u._state().busy).toBe(true);
    kit.onError!({ code: 'pending' });
    expect(u._state().busy).toBe(true);
    await restore;
    expect(u._state().busy).toBe(false);
    expect(u._state().error).toMatch(/approval/);
  });

  it('43hm: timeout checks ownership and a late failure cannot end the retry', async () => {
    jest.useFakeTimers();
    try {
      const { u } = freshUnlock();
      await u.startUnlock();
      let reject!: (e: unknown) => void;
      kit.request = new Promise((_, no) => { reject = no; });
      const first = u.buy();
      await jest.advanceTimersByTimeAsync(1);
      const asks = kit.n!.asked.length;
      await jest.advanceTimersByTimeAsync(60000);
      expect(u._state().busy).toBe(false);
      expect(kit.n!.asked.length).toBeGreaterThan(asks);
      kit.request = undefined;
      await u.buy();
      reject({ code: 'network' });
      await first;
      kit.onError!({ code: 'network' });
      expect(u._state().busy).toBe(true);
    } finally { jest.useRealTimers(); }
  });

  it('43hu: only the matching refund or a synced empty history ends a reported purchase', async () => {
    const { u, SKU } = freshUnlock();
    await u.startUnlock();
    const p = { productId: SKU, id: 'new' };
    kit.history = [{ ...p, id: 'old', revocationDateIOS: 1 }];
    await kit.onPurchase!(p);
    await u.refresh();
    expect(u.isUnlimited()).toBe(true);
    kit.history = [{ ...p, revocationDateIOS: 1 }];
    await u.refresh();
    expect(u.isUnlimited()).toBe(false);
    await kit.onPurchase!(p);
    expect(u.isUnlimited()).toBe(false);
    kit.history = [];
    await kit.onPurchase!(p);
    kit.restoreThrows = true;
    await u.restore();
    expect(u.isUnlimited()).toBe(true);
    kit.restoreThrows = false;
    expect(await u.restore()).toBe('none');
    expect(u.isUnlimited()).toBe(false);
  });

  it('43hu: a notice received during sync beats that Restore and a refund notice ends protection', async () => {
    const { u, SKU } = freshUnlock();
    await u.startUnlock();
    const p = { productId: SKU, id: 'fresh' };
    const restore = u.restore();
    await kit.onPurchase!(p);
    expect(await restore).toBe('restored');
    expect(u.isUnlimited()).toBe(true);
    kit.history = [p];
    const refund = { ...p, revocationDateIOS: 2 };
    await kit.onPurchase!(refund);
    expect(u.isUnlimited()).toBe(false);
  });

  it('43hk: abandoning a picker discards both current and late copies and leaves a retry alone', async () => {
    const { pickerWait } = require('../picker') as typeof import('../picker');
    const drop = jest.fn();
    const done = jest.fn();
    const first = pickerWait(done, drop);
    first.keep('picked');
    first.cancel();
    expect(drop).toHaveBeenCalledWith('picked');
    const second = pickerWait(done, drop);
    expect(first.keep('late')).toBe(false);
    first.finish();
    expect(drop.mock.calls).toEqual([['picked'], ['late']]);
    expect(done).toHaveBeenCalledTimes(1);
    expect(second.keep('retry')).toBe(true);
    second.finish();
    expect(done).toHaveBeenCalledTimes(2);
  });

  it('43hk: a logo saved after cancellation is thrown away', async () => {
    const store = freshStore();
    await store.init();
    const current = jest.fn(() => true);
    const saved = store.setLogo('picture', 'png', current);
    current.mockReturnValue(false);
    expect(await saved).toBe(false);
    expect(store.getState().data.business.logo).toBeNull();
    expect(mockLogosDeleted).toContain('logo.png');
  });

  it('43hn: another lost row adds to the earlier loss only once', async () => {
    let store = freshStore();
    for (let n = 1; n <= 2; n++) {
      mockFiles['plainbill.json'] = JSON.stringify({ ...store.getState().data, docs: [null] });
      jest.resetModules();
      store = require('../store');
      await store.init();
      store.editBusiness({ name: String(n) });
      await store.flush();
      expect(store.damagedRecords()).toBe(n);
    }
    jest.resetModules();
    store = require('../store');
    await store.init();
    expect(store.damagedRecords()).toBe(2);
  });

  it('43hn: a damaged repair count never keeps a readable book shut, and is still counted', async () => {
    const store = freshStore();
    mockFiles['plainbill.json'] = JSON.stringify(store.getState().data);
    mockFiles['plainbill.repairs'] = '0:';
    await store.init();
    expect(store.getState().loadFailed).toBe(false);
    expect(store.damagedRecords()).toBe(1);
    expect(mockFiles['plainbill.repairs']).toBe('0:'); // left as it is until there is something true to write
  });

  it('43hn: successive damaged books each keep their own original', async () => {
    const store = freshStore();
    const first = 'first raw copy';
    mockFiles['plainbill.damaged.json'] = first;
    const raw = JSON.stringify({ ...store.getState().data, docs: [null] });
    mockFiles['plainbill.json'] = raw;
    await store.init();
    store.editBusiness({ name: 'Changed' });
    await store.flush();
    expect(mockFiles['plainbill.damaged.json']).toBe(first);
    expect(Object.values(mockFiles)).toContain(raw);
  });

  it('43hs: no export of stand-ins, even after saving and reopening, then warn before all three files', async () => {
    let store = freshStore();
    clear(mockSecrets);
    mockSecretReads = 'ok';
    mockFiles['plainbill.json'] = JSON.stringify({ ...store.getState().data, docs: [null, null] });
    await store.init();
    store.dismissRepaired();
    store.createDoc('INV'); // an untouched draft cannot make the missing figures complete
    await store.flush();
    expect(JSON.parse(mockFiles['plainbill.json']).docs).toHaveLength(1);
    jest.resetModules();
    store = require('../store');
    await store.init();
    const send = require('../send') as typeof import('../send');
    expect((await send.sendBackup()).result).toBe('failed');
    expect((await send.sendCsv()).result).toBe('failed');
    const id = store.getState().data.docs[0].id;
    store.editItem(store.getState().data.items[0].id, { description: 'Work', unitCents: 100 });
    mockConfirm.mockClear().mockResolvedValue(false);
    expect((await send.sendPdf(id)).result).toBe('closed');
    expect((await send.sendCsv()).result).toBe('closed');
    expect((await send.sendBackup()).result).toBe('closed');
    mockConfirm.mockResolvedValue(true);
    expect(mockConfirm.mock.calls.map(c => c[1])).toEqual(Array(3).fill(expect.stringMatching(/2 /)));
    expect(mockShares).toBe(0);
  });
});

describe('Unlimited on the phone', () => {
  it('43bq/43bu: a fresh price request hides Buy and a failed request must be retried before buying', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    kit.products = 'throws';
    const loading = u.loadPrice();
    expect(u._state()).toMatchObject({ price: null, product: 'loading' });
    await u.buy();
    expect(kit.calls.some(([name]) => name === 'requestPurchase')).toBe(false);
    await loading;
    expect(u._state()).toMatchObject({ price: null, product: 'failed' });
    kit.products = undefined;
    await u.buy();
    expect(u._state().product).toBe('ready');
    expect(kit.calls.some(([name]) => name === 'requestPurchase')).toBe(false);
  });

  it.each(['listener', 'lookup'])('43bq: %s leaves a purchase unfinished when both cache writes fail', async source => {
    const { u, SKU } = freshUnlock();
    await u.startUnlock();
    mockWriteFails = true;
    mockSecretWrites = 'broken';
    try {
      if (source === 'listener') await kit.onPurchase?.({ productId: SKU });
      else {
        kit.owned = true;
        await u.refresh();
      }
      expect(u.isUnlimited()).toBe(true);
      expect(kit.calls.some(([name]) => name === 'finishTransaction')).toBe(false);
    } finally {
      mockWriteFails = false;
    }
  });

  // 43bu as amended by 43gm (2026-12-17): a "0" written while the keychain could not be read would outrank the buyer's
  // record there at every later offline launch. Free is shown; the denial reaches both copies once the keychain reads.
  it('43bu/43gm: a store denial is not written while the keychain is unreadable, and reaches both copies once it reads', async () => {
    const { u } = freshUnlock('1:100');
    mockSecretReads = 'broken';
    await u.startUnlock();
    await new Promise(r => setTimeout(r, 50));
    expect(u.isUnlimited()).toBe(false);
    expect(mockSecrets.unlimited).toBe('1:100');
    expect(mockFiles['unlimited.flag'] ?? null).toBeNull();
    jest.resetModules();
    mockSecretReads = 'ok';
    const again = require('../unlock.native') as typeof import('../unlock.native');
    await again.startUnlock();
    await new Promise(r => setTimeout(r, 50));
    expect(again.isUnlimited()).toBe(false);
    expect(mockSecrets.unlimited).toMatch(/^0:/);
    expect(mockFiles['unlimited.flag']).toMatch(/^0:/);
  });

  it('43di/43dq: a late ownership lookup cannot reverse a newer refund', async () => {
    const { u, SKU } = freshUnlock();
    kit.owned = true;
    await u.startUnlock();
    kit.owned = 'hang';
    const old = u.refresh();
    while (!kit.release) await tick();
    const arrive = (kit as Kit).release!;
    kit.owned = false;
    await u.refresh();
    arrive([{ productId: SKU }]);
    await old;
    expect(u.isUnlimited()).toBe(false);
  });

  it('43di: seeded interleavings keep the newest ownership and pricing answers', async () => {
    let seed = 43;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed;
    };
    for (let sample = 0; sample < 8; sample++) {
      const { u, SKU } = freshUnlock();
      await u.startUnlock();
      const kitApi = require('expo-iap');
      const available = jest.spyOn(kitApi, 'getAvailablePurchases');
      const products = jest.spyOn(kitApi, 'fetchProducts');
      const events: (() => void)[] = [];
      for (let n = 0; n < 3; n++) {
        available.mockImplementationOnce(() => new Promise(resolve => {
          events.push(() => resolve(n === 2 ? [] : [{ productId: SKU }]));
        }));
        products.mockImplementationOnce(() => new Promise((resolve, reject) => {
          events.push(n === 2 ? () => reject(new Error('offline')) : () => resolve([{ id: SKU, displayPrice: '$4.99' }]));
        }));
      }
      const jobs = Array.from({ length: 3 }, () => [u.refresh(), u.loadPrice()]).flat();
      await tick();
      expect(events).toHaveLength(6);
      while (events.length) {
        events.splice(random() % events.length, 1)[0]();
        await tick();
      }
      await Promise.all(jobs);
      expect(u._state()).toMatchObject({ status: 'free', price: null, product: 'failed' });
    }
  });

  it.each(['refresh', 'restore'] as const)('41b: an "owned" from %s is not lost to a newer check that could not reach the store', async how => {
    const { u, SKU } = freshUnlock();
    await u.startUnlock();
    kit.release = undefined;
    kit.owned = 'hang';
    const old = u[how]();
    while (!kit.release) await tick();
    const arrive = (kit as Kit).release!;
    kit.owned = 'throws';
    await u.refresh();
    arrive([{ productId: SKU }]);
    await old;
    expect(u.isUnlimited()).toBe(true);
  });

  it('41b: an older "owned" leaves a newer check free to say the purchase was refunded', async () => {
    const { u, SKU } = freshUnlock();
    await u.startUnlock();
    kit.release = undefined;
    kit.owned = 'hang';
    const old = u.refresh();
    while (!kit.release) await tick();
    const arriveOld = (kit as Kit).release!;
    kit.release = undefined;
    const newer = u.refresh();
    while (!(kit as Kit).release) await tick();
    const arriveNew = (kit as Kit).release!;
    arriveOld([{ productId: SKU }]);
    await old;
    arriveNew([]);
    await newer;
    expect(u.isUnlimited()).toBe(false);
  });

  it('41b: a paid purchase still unlocks when the store cannot be asked again', async () => {
    const { u, SKU } = freshUnlock();
    await u.startUnlock();
    await u.buy();
    await u.refresh(); // the sheet closing brings the app back before the purchase is listed
    kit.owned = 'throws';
    await kit.onPurchase?.({ productId: SKU });
    expect(u.isUnlimited()).toBe(true);
    expect(kit.calls.some(([name]) => name === 'finishTransaction')).toBe(true);
  });

  it('43hu: a late purchase counts despite an empty list and is checked against history', async () => {
    const { u, SKU } = freshUnlock();
    await u.startUnlock();
    await u.buy();
    expect(kit.calls.some(([name]) => name === 'requestPurchase')).toBe(true);
    kit.owned = false;
    await u.refresh();
    const asked = kit.n!.asked.length;
    await kit.onPurchase?.({ productId: SKU });
    expect(kit.n!.asked).toHaveLength(asked + 1);
    expect(kit.n!.asked[asked]).toEqual({ onlyIncludeActiveItemsIOS: false });
    expect(u.isUnlimited()).toBe(true);
    expect(kit.calls.some(([name]) => name === 'finishTransaction')).toBe(true);
  });

  it('uses the right product id', () => {
    expect(freshUnlock().SKU).toBe('app.plainbill.unlimited');
  });

  it('a phone that bought it works offline from the first moment', async () => {
    const { u } = freshUnlock('1');
    kit.connects = false;
    await u.startUnlock();
    expect(u.isUnlimited()).toBe(true);
  });

  it('the App Store not answering never locks a buyer', async () => {
    const { u } = freshUnlock('1');
    kit.owned = 'throws';
    await u.startUnlock();
    expect(u.isUnlimited()).toBe(true);
  });

  it('a refund locks it again and the phone forgets it', async () => {
    const { u } = freshUnlock('1');
    kit.owned = false;
    await u.startUnlock();
    expect(u.isUnlimited()).toBe(false);
    expect(mockSecrets.unlimited).toMatch(/^0:[0-9]+$/);
  });

  it('a new phone with the purchase on the account unlocks without restore', async () => {
    const { u } = freshUnlock();
    kit.owned = true;
    await u.startUnlock();
    expect(u.isUnlimited()).toBe(true);
    expect(mockSecrets.unlimited).toMatch(/^1:[0-9]+$/);
  });

  it('buying unlocks it; cancelling shows no error; a real failure does', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    await u.buy();
    kit.onError!({ code: 'user-cancelled' });
    expect(u.isUnlimited()).toBe(false);
    expect(u._state().error).toBeNull();
    expect(u._state().busy).toBe(false);
    await u.buy();
    kit.onError!({ code: 'network', message: 'Network down' });
    // The error lands on the state the screen reads.
    expect(u._state().error).toMatch(/^Couldn't reach the App Store/); // 43ht: never Apple's own text
    u.clearError();
    await u.buy();
    kit.onPurchase!({ productId: 'app.plainbill.unlimited' });
    expect(u.isUnlimited()).toBe(true);
  });

  it('a purchase that lands during a slow check is not undone by it', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    kit.owned = 'hang';
    const check = u.refresh();
    await tick();
    kit.onPurchase!({ productId: 'app.plainbill.unlimited' });
    kit.release!();
    await check;
    expect(u.isUnlimited()).toBe(true);
  });

  it('restore: found, none found, and could not ask', async () => {
    let { u } = freshUnlock();
    await u.startUnlock();
    kit.owned = true;
    expect(await u.restore()).toBe('restored');

    ({ u } = freshUnlock());
    await u.startUnlock();
    expect(await u.restore()).toBe('none');

    ({ u } = freshUnlock());
    await u.startUnlock();
    kit.restoreThrows = true;
    expect(await u.restore()).toBe('failed');

    ({ u } = freshUnlock());
    await u.startUnlock();
    kit.owned = 'throws';
    expect(await u.restore()).toBe('failed');

    ({ u } = freshUnlock());
    kit.connects = false;
    await u.startUnlock();
    expect(await u.restore()).toBe('failed');
  });

  it('two restore taps share one answer', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    kit.owned = 'hang';
    const a = u.restore();
    const b = u.restore();
    expect(a).toBe(b);
    await tick();
    kit.owned = true;
    kit.release!();
    expect(await a).toBe('none');
  });

  it('a failed connection is tried again on the next tap', async () => {
    const { u } = freshUnlock();
    kit.connects = false;
    await u.startUnlock();
    kit.connects = true;
    kit.owned = true;
    expect(await u.restore()).toBe('restored');
  });

  // APP-CHECKLIST rule 40z: a buyer whose phone could not reach the App Store at start is unlocked as soon as the app
  // comes back to the front with the store reachable, with no restart and no tap.
  it('40z: coming back to the app re-checks a purchase the store could not confirm at start', async () => {
    const { u } = freshUnlock();
    const RN = require('react-native') as typeof import('react-native');
    const back: ((s: string) => void)[] = [];
    jest.spyOn(RN.AppState, 'addEventListener').mockImplementation(((_e: string, h: (s: string) => void) => {
      back.push(h);
      return { remove() {} };
    }) as never);
    kit.connects = false;
    kit.owned = true;
    await u.startUnlock();
    expect(u.isUnlimited()).toBe(false);
    kit.connects = true;
    back.forEach(h => h('background'));
    await tick();
    expect(u.isUnlimited()).toBe(false);
    back.forEach(h => h('active'));
    for (let i = 0; i < 5; i++) await tick();
    expect(u.isUnlimited()).toBe(true);
    expect(mockSecrets.unlimited).toMatch(/^1:[0-9]+$/);
  });

  it('40z: a purchase confirmed by the store while the app is open unlocks at once', async () => {
    const { u, SKU } = freshUnlock();
    kit.connects = true;
    await u.startUnlock();
    expect(u.isUnlimited()).toBe(false);
    kit.onPurchase!({ productId: SKU });
    expect(u.isUnlimited()).toBe(true);
  });

  it('the price loads, and a missing store marks it failed', async () => {
    let { u } = freshUnlock();
    await u.startUnlock();
    expect(u._state().price).toBe('$4.99');
    ({ u } = freshUnlock());
    kit.connects = false;
    await u.startUnlock();
    expect(u._state().product).toBe('failed');
  });
});

// ---------- the keychain's free-send list, and saving ----------
function freshStore() {
  jest.resetModules();
  clear(mockFiles);
  mockWriteFails = false;
  mockWritesLeft = null;
  mockReadFails = false;
  mockFullAfterShare = false;
  mockShares = 0;
  mockShareGate = null;
  return require('../store') as typeof import('../store');
}

describe('the free-send list in the keychain', () => {
  beforeEach(() => {
    clear(mockSecrets);
    mockSecretReads = 'ok';
    mockSecretWrites = 'ok';
  });

  it('an unreadable keychain is never overwritten, and merges once it reads again', async () => {
    const month = require('../sends').monthOf(new Date()) as string;
    mockSecrets.sent = JSON.stringify([`${month}:INV-0001`, `${month}:INV-0002`]);
    mockSecretReads = 'broken';
    const store = freshStore();
    await store.init();
    store.countSend('INV-0003');
    await tick();
    expect(JSON.parse(mockSecrets.sent)).toHaveLength(2);
    mockSecretReads = 'ok';
    await store.reloadSentIfNeeded();
    expect(new Set(JSON.parse(mockSecrets.sent))).toEqual(new Set([`${month}:INV-0001`, `${month}:INV-0002`, `${month}:INV-0003`]));
    // Three sent: the fourth new invoice is refused, a resend is not.
    expect(store.canSend('INV-0004', false)).toBe(false);
    expect(store.canSend('INV-0001', false)).toBe(true);
  });

  it('a count the keychain refused is written before the next send', async () => {
    const store = freshStore();
    await store.init();
    mockSecretWrites = 'broken';
    store.countSend('INV-0001');
    await tick();
    expect(mockSecrets.sent).toBeUndefined();
    mockSecretWrites = 'ok';
    await store.reloadSentIfNeeded();
    expect(JSON.parse(mockSecrets.sent)).toHaveLength(1);
  });
});

describe('saving on a full phone', () => {
  it('the banner clears once a retry gets through, and nothing typed is lost', async () => {
    const store = freshStore();
    await store.init();
    mockWriteFails = true;
    const id = store.createDoc('INV');
    store.editDoc(id, { notes: 'typed while full' });
    expect(await store.flush()).toBe(false);
    expect(store.getState().saveFailed).toBe(true);
    mockWriteFails = false;
    await store.retrySave();
    expect(store.getState().saveFailed).toBe(false);
    expect(mockFiles['plainbill.json']).toContain('typed while full');
  });

  it('a restore the phone cannot save changes nothing and leaves no false banner', async () => {
    const store = freshStore();
    await store.init();
    store.editBusiness({ name: 'Before Co' });
    await store.flush();
    const saved = mockFiles['plainbill.json'];
    const d = store.getState().data;
    const backup = store.readBackupText(require('../backup').exportBackup({ ...d, business: { ...d.business, name: 'After Co' } }, null));
    mockWriteFails = true;
    await expect(store.restore(backup)).rejects.toThrow(/could not save/);
    expect(store.getState().data.business.name).toBe('Before Co');
    expect(mockFiles['plainbill.json']).toBe(saved);
    mockWriteFails = false;
    await tick();
    await store.flush();
    expect(store.getState().saveFailed).toBe(false);
  });

  it('a restored logo keeps its picture type', () => {
    const store = freshStore();
    expect(store.pictureType('/9j/4AAQ')).toBe('jpg');
    expect(store.pictureType('iVBORw0KGgo')).toBe('png');
    expect(store.pictureType('R0lGODlh')).toBe('gif');
    expect(store.pictureType('UklGRiQAAABXRUJQ')).toBe('webp');
    expect(store.pictureType('AAAAGGZ0eXBoZWljAAAA')).toBe('heic');
  });
});

describe('sending and moving phones', () => {
  beforeEach(() => {
    clear(mockSecrets);
    mockSecretReads = 'ok';
    mockSecretWrites = 'ok';
    mockShared = true;
  });

  it('a sent invoice is saved as sent at once, so closing the app straight after cannot leave it a draft', async () => {
    const store = freshStore();
    const send = require('../send') as typeof import('../send');
    await store.init();
    const c = store.createClient({ name: 'Alice' });
    const id = store.createDoc('INV');
    store.setClient(id, c);
    store.editItem(store.getState().data.items.find(i => i.docId === id)!.id, { description: 'Work', unitCents: 100 });
    expect((await send.sendPdf(id)).result).toBe('sent');
    await tick();
    // What is on disk now, with no further save: what a restart would load.
    const disk = JSON.parse(mockFiles['plainbill.json']);
    const doc = (disk.docs ?? disk.data?.docs).find((d: { id: number }) => d.id === id);
    expect(doc).toMatchObject({ status: 'SENT', snapName: 'Alice' });
    expect(JSON.parse(mockSecrets.sent)).toHaveLength(1);
  });

  it('a share sheet closed without sending changes nothing', async () => {
    const store = freshStore();
    const send = require('../send') as typeof import('../send');
    await store.init();
    const id = store.createDoc('INV');
    store.addItem(id, { description: 'Work', unitCents: 100 }); // an empty draft is stopped before the sheet (1.2.0)
    mockShared = false;
    expect((await send.sendPdf(id)).result).toBe('closed');
    expect(store.getState().data.docs.find(d => d.id === id)!.status).toBe('DRAFT');
    expect(mockSecrets.sent).toBeUndefined();
  });

  it('on a new phone, invoices counted on the old one still resend free, and the count never shrinks', async () => {
    const month = require('../sends').monthOf(new Date()) as string;
    const old = freshStore();
    await old.init();
    const d = old.getState().data;
    const text = require('../backup').exportBackup(d, null, 1, [`${month}:INV-0001`, `${month}:INV-0002`]);
    clear(mockSecrets);
    mockSecrets.sent = JSON.stringify([`${month}:INV-0009`]);
    const store = freshStore();
    await store.init();
    await store.restore(store.readBackupText(text));
    await tick();
    expect(new Set(JSON.parse(mockSecrets.sent))).toEqual(new Set([`${month}:INV-0001`, `${month}:INV-0002`, `${month}:INV-0009`]));
    expect(store.canSend('INV-0001', false)).toBe(true);
    expect(store.canSend('INV-0010', false)).toBe(false);
  });
});

// ---------- the two-step file save ----------
describe('the file on the phone', () => {
  type F = { text: string | null; unreadable?: boolean };
  const disk: Record<string, F> = {};
  let steps = 0;
  let killAt = 0;
  let waitForRead: Promise<string> | null = null;
  let keychainSet: (v: string) => Promise<void> = async () => {};
  const step = () => {
    if (killAt && ++steps === killAt) throw new Error('killed');
  };
  function load() {
    jest.resetModules();
    jest.doMock('expo-file-system', () => {
      class File {
        name: string;
        constructor(_dir: unknown, name: string) {
          this.name = name;
        }
        get exists() {
          return this.name in disk;
        }
        async text() {
          if (waitForRead) {
            const wait = waitForRead;
            waitForRead = null;
            return wait;
          }
          if (disk[this.name]?.unreadable) throw new Error('unreadable');
          // As iOS words it for a file that is not there.
          if (!(this.name in disk)) throw new Error(`The file “${this.name}” couldn’t be opened because there is no such file.`);
          return disk[this.name].text as string;
        }
        create() {
          step();
          disk[this.name] = { text: '' };
        }
        // Like expo-file-system 58: the write and the move finish later (rule 43d).
        async write(t: string) {
          await new Promise(r => setTimeout(r, 1));
          step();
          disk[this.name] = { text: t };
        }
        delete() {
          step();
          delete disk[this.name];
        }
        async move(to: File) {
          await new Promise(r => setTimeout(r, 1));
          step();
          disk[to.name] = disk[this.name];
          delete disk[this.name];
          this.name = to.name;
        }
      }
      class Directory {
        list() {
          return Object.keys(disk).map(name => ({ name }));
        }
      }
      return { File, Directory, Paths: { document: 'doc' } };
    });
    jest.doMock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: (_k: string, v: string) => keychainSet(v) }));
    return jest.requireActual('../storage.native') as typeof import('../storage.native');
  }
  beforeEach(() => {
    for (const k of Object.keys(disk)) delete disk[k];
    steps = 0;
    killAt = 0;
    waitForRead = null;
  });

  it('killed at any step of a save: the old or the new book reads back whole, and the next save works', async () => {
    for (let at = 1; at <= 8; at++) {
      for (const k of Object.keys(disk)) delete disk[k];
      const s = load();
      await s.writeText('book.json', 'one');
      steps = 0;
      killAt = at;
      await s.writeText('book.json', 'two').catch(() => undefined);
      killAt = 0;
      expect(['one', 'two']).toContain(await s.readText('book.json'));
      await s.writeText('book.json', 'three');
      expect(await s.readText('book.json')).toBe('three');
      expect(Object.keys(disk)).toEqual(['book.json']);
    }
  });

  it('a save swaps the new text in and leaves no spare copies', async () => {
    const s = load();
    await s.writeText('book.json', 'one');
    await s.writeText('book.json', 'two');
    expect(Object.keys(disk)).toEqual(['book.json']);
    expect(await s.readText('book.json')).toBe('two');
  });

  it('stopped between the two steps: the previous copy is read', async () => {
    const s = load();
    disk['book.json.old'] = { text: 'previous' };
    disk['book.json.tmp'] = { text: 'half' };
    expect(await s.readText('book.json')).toBe('previous');
  });

  it('a file that is there but unreadable throws, never reads as empty', async () => {
    const s = load();
    disk['book.json'] = { text: 'x', unreadable: true };
    await expect(s.readText('book.json')).rejects.toThrow('unreadable');
  });

  it('no file at all reads as a fresh start', async () => {
    expect(await load().readText('book.json')).toBeNull();
  });

  it('43dj: a retry can read the book while an earlier read is still stuck', async () => {
    const s = load();
    disk['book.json'] = { text: 'current' };
    let fail!: (error: Error) => void;
    waitForRead = new Promise<string>((_r, reject) => (fail = reject));
    const old = s.readText('book.json').catch(() => null);
    await tick();
    const retry = s.readText('book.json');
    try {
      expect(await Promise.race([retry, tick().then(() => 'did not read')])).toBe('current');
    } finally {
      fail(new Error('earlier read failed'));
      await old;
    }
  });

  it('43bu: a damaged book or spare is copied aside before a save replaces it', async () => {
    const valid = (t: string) => t.startsWith('ok');
    for (const name of ['book.json', 'book.json.old']) {
      for (const k of Object.keys(disk)) delete disk[k];
      const s = load();
      disk['book.json'] = { text: 'ok main' };
      disk[name] = { text: 'damaged bytes' };
      await s.writeText('book.json', 'ok new', valid);
      expect(await s.readText('book.json', valid)).toBe('ok new');
      expect(Object.entries(disk).some(([k, f]) => /\.damaged-\d+$/.test(k) && f.text === 'damaged bytes')).toBe(true);
    }
  });

  it('43bu: keychain writes land in the order they were made', async () => {
    const s = load();
    const landed: string[] = [];
    let first!: () => void;
    keychainSet = async v => {
      if (v === 'old') await new Promise<void>(r => (first = r));
      landed.push(v);
    };
    const a = s.writeSecret('sent', 'old');
    const b = s.writeSecret('sent', 'new');
    for (let n = 0; n < 20 && !first; n++) await new Promise(r => setTimeout(r, 1));
    first();
    expect(await Promise.all([a, b])).toEqual([true, true]);
    expect(landed).toEqual(['old', 'new']);
    keychainSet = async () => {};
  });

  it('43ew: readAside gives the damaged copies of that file only', async () => {
    const s = load();
    disk['book.json'] = { text: 'now' };
    disk['book.json.damaged-0'] = { text: 'one' };
    disk['book.json.old.damaged-1'] = { text: 'two' };
    disk['other.json.damaged-0'] = { text: 'three' };
    expect((await s.readAside('book.json')).sort()).toEqual(['one', 'two']);
  });

  it('43bu: two writes to a single file never share a temporary copy', async () => {
    const s = load();
    await Promise.all([s.writeText('book.json', 'first'), s.writeText('book.json', 'second')]);
    expect(disk['book.json'].text).toBe('second');
    expect(Object.keys(disk)).toEqual(['book.json']);
  });

  it.each(['', '['])('43dn/43dt: a damaged main %p leaves the good spare readable at every swap step', async damaged => {
    for (let at = 1; at <= 10; at++) {
      const s = load();
      for (const k of Object.keys(disk)) delete disk[k];
      disk['book.json'] = { text: damaged };
      disk['book.json.old'] = { text: '{"version":"old"}' };
      const valid = (raw: string) => raw.startsWith('{');
      expect(await s.readText('book.json', valid)).toBe('{"version":"old"}');
      steps = 0;
      killAt = at;
      await s.writeText('book.json', '{"version":"new"}', valid).catch(() => {});
      killAt = 0;
      expect(await s.readText('book.json', valid)).toMatch(/^{"version":"(old|new)"}$/);
      expect(Object.keys(disk).some(k => k.startsWith('book.json.damaged') && disk[k].text === damaged)).toBe(true);
    }
  });

  it('43dt: both damaged copies are set aside before the file is locked', async () => {
    const s = load();
    disk['book.json'] = { text: '' };
    disk['book.json.old'] = { text: '[' };
    await expect(s.readText('book.json', () => false)).rejects.toThrow();
    const kept = Object.keys(disk).filter(k => /^book\.json(?:\.old)?\.damaged-/.test(k)).map(k => disk[k].text);
    expect(kept).toEqual(expect.arrayContaining(['', '[']));
  });

  it('43bp/43dn: a failed replacement never makes two damaged copies look like a new book', async () => {
    for (let at = 1; at <= 8; at++) {
      const s = load();
      for (const k of Object.keys(disk)) delete disk[k];
      const valid = (raw: string) => raw.startsWith('{');
      disk['book.json'] = { text: '[' };
      disk['book.json.old'] = { text: '' };
      steps = 0;
      killAt = at;
      const replaced = await s.writeText('book.json', '{"ok":true}', valid).then(() => true, () => false);
      killAt = 0;
      if (!replaced) await expect(s.readText('book.json', valid)).rejects.toThrow();
    }
  });

  it('43bu: a writable flag can be replaced after a refused read and the old bytes remain', async () => {
    const s = load();
    disk['flag'] = { text: '1:1', unreadable: true };
    await s.writeText('flag', '0:2', raw => /^[01]/.test(raw));
    expect(await s.readText('flag')).toBe('0:2');
    expect(Object.entries(disk).some(([name, file]) => name !== 'flag' && file.text === '1:1')).toBe(true);
  });
});

// Rule 42w: an old logo whose delete failed (or a new one the app closed before keeping) is cleared at the next launch,
// keeping the logo in use and any logo the copy kept aside from a repaired file names; nothing when the book did not read.
describe('42w: logo files nothing uses are cleared at launch', () => {
  beforeEach(() => void (mockLogoSweeps.length = 0));

  it('keeps the logo in use and the one the kept-aside copy names', async () => {
    const store = freshStore();
    const business = { ...require('../model').emptyBusiness(), logo: 'logo-2.png' };
    mockFiles['plainbill.json'] = JSON.stringify({ v: 1, business, docs: [], items: [], clients: [] });
    mockFiles['plainbill.damaged.json'] = JSON.stringify({ business: { logo: 'logo-1.jpg' } });
    await store.init();
    expect(store.getState().data.business.logo).toBe('logo-2.png');
    expect(mockLogoSweeps).toEqual([['logo-2.png', 'logo-1.jpg']]);
  });

  it('43ew: keeps a logo named only in a damaged copy moved aside', async () => {
    const store = freshStore();
    const business = { ...require('../model').emptyBusiness(), logo: 'logo-2.png' };
    mockFiles['plainbill.json'] = JSON.stringify({ v: 1, business, docs: [], items: [], clients: [] });
    mockAside = ['{"business":{"logo":"logo-3.png"'];
    try {
      await store.init();
      expect(mockLogoSweeps).toEqual([['logo-2.png', 'logo-3.png']]);
    } finally {
      mockAside = [];
    }
  });

  it('a book that could not be read clears no logo', async () => {
    const store = freshStore();
    mockFiles['plainbill.json'] = '{"v":1,"business":{"logo":"logo-2.png"'; // cut off: it does not read
    await store.init();
    expect(store.getState().loadFailed).toBe(true);
    expect(mockLogoSweeps).toEqual([]);
  });
});

// ---------- APP-CHECKLIST rules 41a-41d ----------
describe('41a: a failed read is not "no file yet"', () => {
  it('a read error locks saving, so typing never writes an empty book over the saved one', async () => {
    const store = freshStore();
    mockFiles['plainbill.json'] = JSON.stringify({ v: 1, docs: [], items: [], clients: [{ id: 1, name: 'Kept' }] });
    mockReadFails = true;
    await store.init();
    expect(store.getState().loadFailed).toBe(true);
    const id = store.createDoc('INV');
    store.editDoc(id, { notes: 'typed after the read failed' });
    expect(await store.flush()).toBe(false);
    expect(mockFiles['plainbill.json']).toContain('Kept');
    expect(mockFiles['plainbill.json']).not.toContain('typed after');
  });

  it('the browser preview: storage it cannot reach throws or answers "unknown", never "empty"', async () => {
    const web = require('../storage.ts') as typeof import('../storage');
    expect(typeof (globalThis as { localStorage?: unknown }).localStorage).toBe('undefined');
    await expect(web.readText('plainbill.json')).rejects.toThrow();
    await expect(web.writeText('plainbill.json', '{}')).rejects.toThrow();
    expect(await web.readSecret('sent')).toBeUndefined();
    expect(await web.writeSecret('sent', '[]')).toBe(false);
  });
});

describe('41b: a late check never undoes a newer answer', () => {
  it('a slow "not owned" check that started before a restore found it leaves Unlimited on', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    kit.owned = 'hang';
    const slow = u.refresh();
    await tick();
    const release = kit.release!;
    kit.owned = true;
    expect(await u.restore()).toBe('restored');
    release();
    await slow;
    expect(u.isUnlimited()).toBe(true);
    expect(mockSecrets.unlimited).toMatch(/^1:[0-9]+$/);
  });

  it('a slow restore that started before a purchase reports it and does not overwrite it', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    kit.owned = 'hang';
    const r = u.restore();
    await tick();
    await tick();
    kit.onPurchase!({ productId: 'app.plainbill.unlimited' });
    kit.owned = true;
    kit.release!();
    expect(await r).toBe('restored');
    expect(u.isUnlimited()).toBe(true);
  });

  it('a refund seen by a newer check is not undone by the cached "owned" read at start', async () => {
    const { u } = freshUnlock('1');
    kit.owned = false;
    await u.startUnlock();
    expect(u.isUnlimited()).toBe(false);
  });
});

describe('41c: protected documents are re-checked when Delete is answered', () => {
  it('a document sent or paid while the question was open is not deleted', async () => {
    const store = freshStore();
    await store.init();
    const id = store.createDoc('INV');
    const asked = store.getState().data.docs.find(d => d.id === id)!.status;
    store.setStatus(id, 'PAID');
    expect(store.deleteDoc(id, asked)).toBe(false);
    expect(store.getState().data.docs.some(d => d.id === id)).toBe(true);
    expect(store.deleteDoc(id, 'PAID')).toBe(true);
    expect(store.getState().data.docs.some(d => d.id === id)).toBe(false);
  });

  it('the question names a paid or sent document as such', () => {
    const ops = require('../ops') as typeof import('../ops');
    expect(ops.deleteQuestion({ number: 'INV-0004', status: 'PAID' })).toMatch(/^INV-0004 is marked paid\. .*cannot be undone/);
    expect(ops.deleteQuestion({ number: 'INV-0004', status: 'SENT' })).toMatch(/^INV-0004 has been sent\./);
    expect(ops.deleteQuestion({ number: 'INV-0004', status: 'DRAFT' })).toBe('This removes it from the phone. It cannot be undone.');
  });
});

describe('41d: a free send is counted only once it is saved', () => {
  beforeEach(() => {
    clear(mockSecrets);
    mockSecretReads = 'ok';
    mockSecretWrites = 'ok';
    mockShared = true;
  });

  it('the phone filling up right after sharing charges nothing', async () => {
    const store = freshStore();
    const send = require('../send') as typeof import('../send');
    await store.init();
    const id = store.createDoc('INV');
    store.editItem(store.getState().data.items.find(i => i.docId === id)!.id, { description: 'Work', unitCents: 100 });
    mockFullAfterShare = true;
    await send.sendPdf(id);
    await tick();
    expect(store.getState().sent).toHaveLength(0);
    expect(mockSecrets.sent).toBeUndefined();
  });

  it('a send that is saved is counted, once', async () => {
    const store = freshStore();
    const send = require('../send') as typeof import('../send');
    await store.init();
    const id = store.createDoc('INV');
    store.editItem(store.getState().data.items.find(i => i.docId === id)!.id, { description: 'Work', unitCents: 100 });
    expect((await send.sendPdf(id)).result).toBe('sent');
    expect((await send.sendPdf(id)).result).toBe('sent');
    await tick();
    expect(store.getState().sent).toHaveLength(1);
  });
});

// ---------- outside review (Codex), five defects ----------
describe('review 1: a field missing from the file is a repair, never a quiet default', () => {
  async function savedFile() {
    const store = freshStore();
    await store.init();
    const id = store.createDoc('INV');
    store.editItem(store.getState().data.items.find(i => i.docId === id)!.id, { description: 'Roof', unitCents: 50000, qtyMilli: 1000 });
    await store.flush();
    return JSON.parse(mockFiles['plainbill.json']);
  }
  const repair = (raw: unknown) => require('../repair').repairData(raw, 'USD', 20000);

  it('a line with no price is counted and marked for review, not read as 0', async () => {
    const raw = await savedFile();
    delete raw.items[0].unitCents;
    const r = repair(raw);
    expect(r.fixed).toBeGreaterThan(0);
    expect(r.data.items[0]).toMatchObject({ description: 'Roof', review: 'price' });
    const noQty = await savedFile();
    delete noQty.items[0].qtyMilli;
    expect(repair(noQty).data.items[0].review).toBe('qty');
  });

  it('a missing list of lines, or a missing text field, is counted', async () => {
    const raw = await savedFile();
    delete raw.items;
    expect(repair(raw).fixed).toBeGreaterThan(0);
    const raw2 = await savedFile();
    delete raw2.docs[0].notes;
    expect(repair(raw2).fixed).toBeGreaterThan(0);
    const raw3 = await savedFile();
    delete raw3.business.name;
    expect(repair(raw3).fixed).toBeGreaterThan(0);
    // An untouched file counts nothing.
    expect(repair(await savedFile()).fixed).toBe(0);
  });

  it('opening such a file keeps the original aside, shows the notice, and the line cannot be sent until fixed', async () => {
    const raw = await savedFile();
    delete raw.items[0].unitCents;
    const text = JSON.stringify(raw);
    const store = freshStore();
    mockFiles['plainbill.json'] = text;
    clear(mockSecrets);
    mockShared = true;
    await store.init();
    expect(mockFiles[require('../repair').DAMAGED_COPY]).toBe(text);
    expect(store.getState().repaired).toBeGreaterThan(0);
    const send = require('../send') as typeof import('../send');
    const doc = store.getState().data.docs[0];
    const out = await send.sendPdf(doc.id);
    expect(out.result).toBe('failed');
    expect(out.message).toMatch(/lost its price or quantity/);
    expect(mockShares).toBe(0);
    store.editItem(store.getState().data.items[0].id, { unitCents: 50000 });
    expect(store.getState().data.items[0].review).toBeUndefined();
    expect((await send.sendPdf(doc.id)).result).toBe('sent');
  });
});

describe('review 2: a late send can only mark the document it started with', () => {
  beforeEach(() => {
    clear(mockSecrets);
    mockSecretReads = 'ok';
    mockSecretWrites = 'ok';
    mockShared = true;
  });

  it('ids are never reused after a delete, and the high mark survives a reopen and a restore', async () => {
    const store = freshStore();
    await store.init();
    const a = store.createDoc('INV');
    const aLine = store.getState().data.items.find(i => i.docId === a)!.id;
    store.deleteDoc(a, 'DRAFT');
    const b = store.createDoc('INV');
    expect(b).not.toBe(a);
    expect(store.getState().data.items.find(i => i.docId === b)!.id).not.toBe(aLine);
    await store.flush();
    const raw = JSON.parse(mockFiles['plainbill.json']);
    const top = raw.lastId as number;
    expect(top).toBeGreaterThanOrEqual(Math.max(a, b, aLine));
    // Reopening the file: the next id is still above everything ever handed out.
    const r = require('../repair').repairData(raw, 'USD', 20000);
    expect(r.data.lastId).toBe(top);
    // Restoring a backup: the next id is above both books.
    const backup = require('../backup').exportBackup(store.getState().data, null);
    await store.restore(store.readBackupText(backup));
    const c = store.createDoc('EST');
    expect(c).toBeGreaterThan(top);
  });

  it('a send that finishes after its invoice was deleted and a new one made does not mark the new one', async () => {
    const store = freshStore();
    const send = require('../send') as typeof import('../send');
    await store.init();
    const a = store.createDoc('INV');
    store.editItem(store.getState().data.items.find(i => i.docId === a)!.id, { description: 'Work', unitCents: 100 });
    let open!: () => void;
    mockShareGate = new Promise(r => (open = r));
    const sending = send.sendPdf(a);
    while (mockShares === 0) await tick();
    store.deleteDoc(a, 'DRAFT');
    const b = store.createDoc('INV');
    open();
    await sending;
    expect(store.getState().data.docs.find(d => d.id === b)!.status).toBe('DRAFT');
  });

  it('a send that finishes after a restore does not mark the restored book', async () => {
    const store = freshStore();
    const send = require('../send') as typeof import('../send');
    await store.init();
    const a = store.createDoc('INV');
    store.editItem(store.getState().data.items.find(i => i.docId === a)!.id, { description: 'Work', unitCents: 100 });
    const backup = require('../backup').exportBackup(store.getState().data, null);
    let open!: () => void;
    mockShareGate = new Promise(r => (open = r));
    const sending = send.sendPdf(a);
    while (mockShares === 0) await tick();
    await store.restore(store.readBackupText(backup));
    open();
    await sending;
    expect(store.getState().data.docs.every(d => d.status === 'DRAFT')).toBe(true);
  });
});

describe('43dq: older ownership answers do not override newer readings', () => {
  it('a Restore that disagrees with a newer foreground check is asked again', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    kit.release = undefined;
    kit.owned = 'hang';
    const r = u.restore();
    for (let i = 0; i < 10 && !kit.release; i++) await tick();
    const release = kit.release!;
    kit.owned = false;
    await u.refresh();
    const asked = kit.n!.asked.length;
    release([{ productId: 'app.plainbill.unlimited' }]);
    expect(await r).toBe('failed');
    expect(kit.n!.asked).toHaveLength(asked + 1);
    expect(u.isUnlimited()).toBe(false);
  });

  it('a slow check that finds it, overtaken by a newer "no", is ignored', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    kit.release = undefined;
    kit.owned = 'hang';
    const slow = u.refresh();
    for (let i = 0; i < 10 && !kit.release; i++) await tick();
    const release = kit.release!;
    kit.owned = false;
    await u.refresh();
    release([{ productId: 'app.plainbill.unlimited' }]);
    await slow;
    expect(u.isUnlimited()).toBe(false);
  });

  it('a refund seen by a newer check than the purchase still locks it', async () => {
    const { u } = freshUnlock();
    kit.owned = true;
    await u.startUnlock();
    expect(u.isUnlimited()).toBe(true);
    kit.owned = false;
    await u.refresh();
    expect(u.isUnlimited()).toBe(false);
  });
});

describe('review 4: only currencies kept to the cent are offered', () => {
  const money = () => require('../money') as typeof import('../money');
  it('every currency the app accepts has 2 decimal places or fewer', () => {
    const m = money();
    const all = (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('currency');
    const offered = all.filter(c => m.canBillIn(c));
    expect(offered.length).toBeGreaterThan(100);
    for (const c of offered) expect(m.minorUnits(c)).toBeLessThanOrEqual(2);
    for (const c of ['USD', 'EUR', 'GBP', 'JPY']) expect(m.canBillIn(c)).toBe(true);
  });

  it('three-decimal currencies are refused, but old documents in them still read, with a note', () => {
    const m = money();
    for (const c of ['KWD', 'BHD', 'OMR', 'JOD', 'TND', 'IQD', 'LYD']) {
      expect(m.minorUnits(c)).toBe(3);
      expect(m.canBillIn(c)).toBe(false);
      expect(m.decimalsNote(c)).toBe(`${c} uses 3 decimal places; Plainbill keeps and shows amounts to 2.`);
    }
    expect(m.decimalsNote('USD')).toBeNull();
    expect(m.format(12345, 'KWD', 'en-US')).toMatch(/123\.45/);
  });
});

describe('review 5: every export waits for the save and stops if it failed', () => {
  const runs: [string, (s: typeof import('../send'), id: number) => Promise<{ result: string; message?: string }>][] = [
    ['spreadsheet', s => s.sendCsv()],
    ['backup', s => s.sendBackup()],
    ['PDF', (s, id) => s.sendPdf(id)],
  ];
  for (const [name, run] of runs) {
    it(`the ${name} is not handed over when the phone could not save`, async () => {
      const store = freshStore();
      const send = require('../send') as typeof import('../send');
      mockShared = true;
      await store.init();
      const id = store.createDoc('INV');
      store.editItem(store.getState().data.items.find(i => i.docId === id)!.id, { description: 'Work', unitCents: 100 });
      mockWriteFails = true;
      const out = await run(send, id);
      expect(out.result).toBe('failed');
      expect(out.message).toMatch(/could not save/);
      expect(mockShares).toBe(0);
      mockWriteFails = false;
      expect((await run(send, id)).result).toBe('sent');
    });
  }
});

// Rule sweep 2026-11-25 (APP-CHECKLIST 43df). Before the 42b tests, which swap the files module for good.
describe('43df: red fields block what uses their saved value', () => {
  it('43df: a field shown in red stops the PDF, the spreadsheet and the backup, with the reason', async () => {
    const store = freshStore();
    const send = require('../send') as typeof import('../send');
    const invalid = require('../invalid') as typeof import('../invalid');
    mockShared = true;
    await store.init();
    const id = store.createDoc('INV');
    store.editItem(store.getState().data.items.find(i => i.docId === id)!.id, { description: 'Work', unitCents: 100 });
    const screen = {};
    invalid.markInvalid(id, screen, 'tax', true);
    for (const out of [await send.sendPdf(id), await send.sendCsv(), await send.sendBackup()]) {
      expect(out.result).toBe('failed');
      expect(out.message).toMatch(/marked in red/);
    }
    expect(mockShares).toBe(0);
    invalid.markInvalid(id, screen, 'tax', false);
    expect(await send.sendPdf(id)).toEqual({ result: 'sent' });
    // A screen closing takes its marks with it.
    invalid.markInvalid(id, screen, 'qty', true);
    invalid.clearInvalid(screen);
    expect((await send.sendCsv()).result).toBe('sent');
  });
});

describe('43l: an outward step is re-checked at the moment it happens', () => {
  const setApp = (s: string) => ((require('react-native').AppState as { currentState: string }).currentState = s);
  afterEach(() => setApp('active'));

  /** A store and the unlock code loaded together, as send.ts sees them. */
  function storeWithUnlock() {
    freshUnlock(); // resets the fake store and keychain
    const store = freshStore(); // a fresh load of the app code, unlock included
    const u = require('../unlock.native') as typeof import('../unlock.native');
    const send = require('../send') as typeof import('../send');
    return { store, u, send };
  }
  function invoice(store: typeof import('../store')) {
    const id = store.createDoc('INV');
    store.editItem(store.getState().data.items.find(i => i.docId === id)!.id, { description: 'Work', unitCents: 100 });
    return id;
  }

  it('a send reads Unlimited when its turn comes, not from the tap: a purchase made while it waited counts', async () => {
    clear(mockSecrets);
    mockShared = true;
    const { store, u, send } = storeWithUnlock();
    await store.init();
    await u.startUnlock();
    for (let k = 0; k < 3; k++) expect((await send.sendPdf(invoice(store))).result).toBe('sent');
    const fourth = invoice(store);
    expect((await send.sendPdf(fourth)).result).toBe('limit');
    kit.onPurchase!({ productId: 'app.plainbill.unlimited' });
    expect((await send.sendPdf(fourth)).result).toBe('sent');
    await tick();
    expect(store.getState().sent).toHaveLength(3); // an Unlimited send is never counted
  });

  it('no share sheet opens once the person has left the app', async () => {
    clear(mockSecrets);
    mockShared = true;
    const { store, send } = storeWithUnlock();
    await store.init();
    const id = invoice(store);
    setApp('background');
    expect((await send.sendPdf(id)).result).toBe('closed');
    expect((await send.sendBackup()).result).toBe('closed');
    expect((await send.sendCsv()).result).toBe('closed');
    expect(mockShares).toBe(0);
    expect(store.getState().data.docs.find(d => d.id === id)!.status).toBe('DRAFT');
    expect(store.getState().sent).toHaveLength(0);
  });

  it('Buy asks the store again first: an account that already owns it is unlocked, never shown the sheet', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    kit.owned = true;
    kit.calls = [];
    await u.buy();
    expect(u.isUnlimited()).toBe(true);
    expect(kit.calls.some(c => c[0] === 'requestPurchase')).toBe(false);
  });

  it('Buy shows no purchase sheet once the person has left the app', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    kit.calls = [];
    setApp('background');
    await u.buy();
    expect(kit.calls.some(c => c[0] === 'requestPurchase')).toBe(false);
    expect(u._state().busy).toBe(false);
  });
});

// ---------- rules 43r-43t ----------
describe('43r-43t: counted and confirmed only on what really happened', () => {
  beforeEach(() => {
    clear(mockSecrets);
    mockSecretReads = 'ok';
    mockSecretWrites = 'ok';
    mockShared = true;
  });
  afterEach(() => jest.useRealTimers());

  it('43r: a restore the phone could not save leaves the book era where it was', async () => {
    const store = freshStore();
    await store.init();
    const era = store.getState().era;
    const backup = store.readBackupText(require('../backup').exportBackup(store.getState().data, null));
    mockWriteFails = true;
    await expect(store.restore(backup)).rejects.toThrow(/could not save/);
    expect(store.getState().era).toBe(era);
  });

  it('43s: setting a logo says whether it was saved', async () => {
    const store = freshStore();
    await store.init();
    mockWriteFails = true;
    expect(await store.setLogo('iVBORw0KGgo', 'png')).toBe(false);
    mockWriteFails = false;
    expect(await store.setLogo('iVBORw0KGgo', 'png')).toBe(true);
  });

  it('43t: a share sheet open across the turn of the month charges the month it was checked against', async () => {
    const real = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'performance', 'hrtime'] as const;
    jest.useFakeTimers({ now: new Date(2026, 10, 30, 23, 59, 0), doNotFake: [...real] });
    const store = freshStore();
    const send = require('../send') as typeof import('../send');
    await store.init();
    const id = store.createDoc('INV');
    store.editItem(store.getState().data.items.find(i => i.docId === id)!.id, { description: 'Work', unitCents: 100 });
    const number = store.getState().data.docs.find(d => d.id === id)!.number;
    let release = () => {};
    mockShareGate = new Promise<void>(r => (release = r));
    const sending = send.sendPdf(id);
    while (mockShares === 0) await tick();
    jest.setSystemTime(new Date(2026, 11, 1, 0, 0, 30));
    release();
    expect((await sending).result).toBe('sent');
    await tick();
    expect(JSON.parse(mockSecrets.sent)).toEqual([`2026-11:${number}`]);
  });
});

describe('42b: the native calls really happen', () => {
  it('Buy asks Apple for the Unlimited product, and a purchase is finished with Apple', async () => {
    const { u, SKU } = freshUnlock();
    await u.startUnlock();
    kit.calls = [];
    await u.buy();
    expect(kit.calls).toEqual([['requestPurchase', { request: { apple: { sku: SKU } }, type: 'in-app' }]]);
    const p = { productId: SKU };
    kit.onPurchase!(p);
    await tick();
    expect(kit.calls).toContainEqual(['finishTransaction', { purchase: p, isConsumable: false }]);
  });

  it('Restore asks Apple to sync before checking', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    kit.calls = [];
    await u.restore();
    expect(kit.calls[0]).toEqual(['restorePurchases']);
  });

  function keychain(fails: number) {
    jest.resetModules();
    const store: Record<string, string> = {};
    const seen = { reads: 0, writes: 0 };
    jest.doMock('expo-secure-store', () => ({
      getItemAsync: async (k: string) => {
        if (++seen.reads <= fails) throw new Error('locked');
        return store[k] ?? null;
      },
      setItemAsync: async (k: string, v: string) => {
        if (++seen.writes <= fails) throw new Error('locked');
        store[k] = v;
      },
    }));
    jest.doMock('expo-file-system', () => ({ File: class {}, Paths: {} }));
    return { s: jest.requireActual('../storage.native') as typeof import('../storage.native'), store, seen };
  }

  it('the keychain is really written and read, retried while the phone is locked, and a lasting failure is said', async () => {
    let k = keychain(0);
    expect(await k.s.writeSecret('sent', '["2026-11:INV-0001"]')).toBe(true);
    expect(k.store).toEqual({ sent: '["2026-11:INV-0001"]' });
    expect(await k.s.readSecret('sent')).toBe('["2026-11:INV-0001"]');
    expect(await k.s.readSecret('other')).toBeNull();
    k = keychain(2);
    expect(await k.s.writeSecret('sent', 'x')).toBe(true);
    expect(await k.s.readSecret('sent')).toBe('x');
    k = keychain(9);
    expect(await k.s.writeSecret('sent', 'x')).toBe(false);
    expect(await k.s.readSecret('sent')).toBeUndefined();
    expect(k.seen).toEqual({ reads: 3, writes: 3 });
  });

  it('the PDF is really printed from the page and named; a send counts only when the sheet says it was sent', async () => {
    jest.resetModules();
    const printed: unknown[] = [];
    const moved: string[] = [];
    jest.doMock('expo-print', () => ({
      printToFileAsync: async (o: unknown) => {
        printed.push(o);
        return { uri: 'cache/print-123.pdf' };
      },
    }));
    // Keeps the rest of the files mock: a doMock outlives this test, and later sends need logoDataUri.
    jest.doMock('../files', () => ({
      logoDataUri: async () => null,
      logoBase64: async () => null,
      cacheText: (n: string) => n,
      clearOldShares: () => {},
      renameInCache: (uri: string, name: string) => {
        moved.push(`${uri} -> ${name}`);
        return `cache/${name}`;
      },
    }));
    const rn = require('react-native') as typeof import('react-native');
    let answer: string = rn.Share.sharedAction;
    const shares: unknown[] = [];
    jest.spyOn(rn.Share, 'share').mockImplementation(async (c: unknown) => {
      shares.push(c);
      return { action: answer } as never;
    });
    const sh = jest.requireActual('../share.native') as typeof import('../share.native');
    expect(await sh.pdfFile('<p>hi</p>', 'Invoice INV-0001.pdf')).toBe('cache/Invoice INV-0001.pdf');
    expect(printed).toEqual([expect.objectContaining({ html: '<p>hi</p>' })]);
    expect(moved).toEqual(['cache/print-123.pdf -> Invoice INV-0001.pdf']);
    expect(await sh.shareFile('cache/a.pdf', 'a.pdf', 'Invoice')).toBe(true);
    expect(shares).toEqual([{ url: 'cache/a.pdf', title: 'Invoice' }]);
    answer = rn.Share.dismissedAction;
    expect(await sh.shareFile('cache/a.pdf', 'a.pdf', 'Invoice')).toBe(false);
  });
});

// Rule sweep 2026-11-25 (APP-CHECKLIST 43cb, 43cc, 43cm).
describe('43cb-43cm: revoked purchases, Ask to Buy, clock set back', () => {
  const revoked = { productId: 'app.plainbill.unlimited', revocationDateIOS: 1_700_000_000_000 };

  it('43cb: a purchase Apple revoked never counts in the purchase list', async () => {
    const { u } = freshUnlock('1');
    require('expo-iap').getAvailablePurchases = async () => [revoked];
    await u.startUnlock();
    expect(u.isUnlimited()).toBe(false);
  });

  it('43cb: a revoked or still-pending purchase from the live listener does not unlock', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    kit.onPurchase!(revoked);
    kit.onPurchase!({ productId: 'app.plainbill.unlimited', purchaseState: 'pending' } as never);
    await tick();
    expect(u.isUnlimited()).toBe(false);
    kit.onPurchase!({ productId: 'app.plainbill.unlimited' });
    expect(u.isUnlimited()).toBe(true);
  });

  it('43cc: Ask to Buy is a waiting state in plain words, not a failure, and stops the spinner', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    await u.buy();
    kit.onError!({ code: 'deferred-payment', message: 'SKErrorDomain 4' });
    expect(u._state().busy).toBe(false);
    expect(u._state().error).toMatch(/approv/i);
    expect(u._state().error).not.toMatch(/SKError/);
    expect(u.isUnlimited()).toBe(false);
  });

  it('43cm: the remembered answer is stamped after the one it replaces, even with the clock set back', async () => {
    // "Owned" was written while the clock ran a year fast; the refund is seen after it was put right.
    const ahead = Date.now() + 365 * 86_400_000;
    const { u } = freshUnlock(`1:${ahead}`);
    mockFiles['unlimited.flag'] = `1:${ahead}`;
    kit.owned = false;
    await u.startUnlock();
    await tick();
    expect(u.newestCopy(mockSecrets.unlimited, `1:${ahead}`)).toBe('0');
    expect(u.newestCopy(mockFiles['unlimited.flag'], `1:${ahead}`)).toBe('0');
  });
});

// Stryker survivors in unlock.native.ts (B3): each test below fails on a mutant that used to live.
// ---------- Codex's read of 1.0.2 (2026-11-28); before the tests that unlink the store module ----------
describe('Codex 1.0.2: sends, the unlock start and the price', () => {
  afterEach(() => {
    mockSecretGate = null;
    mockHangFile = null;
    mockWriteGate = null;
    mockLateFile = null;
    mockWriteFails = false;
  });

  it('C3b: a restore that fails while the send waits lets the send go on with the book it was tapped on', async () => {
    clear(mockSecrets);
    mockShared = true;
    mockSecretReads = 'broken';
    const store = freshStore();
    const send = require('../send') as typeof import('../send');
    await store.init();
    mockSecretReads = 'ok';
    const a = store.createDoc('INV');
    store.editItem(store.getState().data.items.find(i => i.docId === a)!.id, { description: 'Work', unitCents: 100 });
    await store.flush();
    const backup = require('../backup').exportBackup(store.getState().data, null);
    let answer!: (v: string | null) => void;
    mockSecretGate = new Promise(r => (answer = r));
    const sending = send.sendPdf(a);
    await tick();
    mockSecretGate = null;
    let land!: () => void;
    // The restore's save fails, once, after the keychain has answered.
    mockWriteGate = new Promise((_r, rej) => (land = () => rej(new Error('full'))));
    const restoring = store.restore(store.readBackupText(backup)).catch(() => 'failed');
    await tick();
    answer('[]'); // the keychain answers while the restore is still saving
    await tick();
    mockWriteGate = null;
    land();
    expect(await restoring).toBe('failed');
    expect(await sending).toEqual({ result: 'sent' });
    expect(mockShares).toBe(1);
  });

  it('C5b: a flag file that answers late with a newer refund locks again while StoreKit is unreachable', async () => {
    const { u } = freshUnlock('1:100');
    mockLateFile = { text: '0:101', ms: 3500 };
    kit.connects = false;
    await u.startUnlock();
    expect(u.isUnlimited()).toBe(true); // the keychain copy fills the gap
    await new Promise(r => setTimeout(r, 1000));
    expect(u.isUnlimited()).toBe(false);
  });

  it('43bq: only the newest price request counts, even when it failed', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    expect(u._state().price).toBe('$4.99');
    // The older request's price arrives after the newer request failed.
    let answerOlder!: () => void;
    kit.products = new Promise(r => (answerOlder = () => r([{ id: 'app.plainbill.unlimited', displayPrice: '$3.99' }]))) as unknown as [];
    const asked = kit.n!.fetch;
    const older = u.loadPrice();
    while (kit.n!.fetch === asked) await tick();
    kit.products = 'throws';
    await u.loadPrice();
    expect(u._state().price).toBeNull();
    answerOlder();
    await older;
    expect(u._state()).toMatchObject({ price: null, product: 'failed' });
  });

  it('C3: a send tapped before a restore never shares the restored book, even when an id matches', async () => {
    clear(mockSecrets);
    mockShared = true;
    mockSecretReads = 'broken'; // the count is unread at start, so the send asks the keychain again first
    const store = freshStore();
    const send = require('../send') as typeof import('../send');
    await store.init();
    mockSecretReads = 'ok';
    const a = store.createDoc('INV');
    const line = store.getState().data.items.find(i => i.docId === a)!.id;
    store.editItem(line, { description: 'Other client', unitCents: 100 });
    const backup = require('../backup').exportBackup(store.getState().data, null);
    store.editItem(line, { description: 'Mine' });
    let answer!: (v: string | null) => void;
    mockSecretGate = new Promise(r => (answer = r));
    const sending = send.sendPdf(a);
    await tick();
    mockSecretGate = null;
    await store.restore(store.readBackupText(backup));
    answer('[]');
    const out = await sending;
    expect(out.result).toBe('failed');
    expect(mockShares).toBe(0);
  });

  it('C5: a keychain and flag file that never answer still let the StoreKit check run', async () => {
    const { u } = freshUnlock('1:5');
    mockSecretGate = new Promise(() => {});
    mockHangFile = 'unlimited.flag';
    kit.owned = true;
    const done = await Promise.race([u.startUnlock().then(() => true), new Promise(r => setTimeout(() => r(false), 8000))]);
    expect(done).toBe(true);
    expect(kit.n!.asked.length).toBeGreaterThan(0);
    expect(u.isUnlimited()).toBe(true);
  });

  it('C8: the App Store answering with no product takes the old price and Buy away', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    expect(u._state()).toMatchObject({ price: '$4.99', product: 'ready' });
    kit.products = [];
    await u.loadPrice();
    expect(u._state()).toMatchObject({ price: null, product: 'failed' });
    // A store that cannot be reached clears an earlier price too.
    kit.products = undefined;
    await u.loadPrice();
    kit.products = 'throws';
    await u.loadPrice();
    expect(u._state()).toMatchObject({ price: null, product: 'failed' });
  });
});

describe('Unlimited on the phone: the details the screen reads', () => {
  const NO_STORE = "Couldn't reach the App Store. Check your connection and try again.";
  const buys = () => kit.calls.filter(c => c[0] === 'requestPurchase').length;

  it('before anything is asked the screen shows "checking", no price, nothing busy', () => {
    const { u } = freshUnlock();
    expect(u._state()).toEqual({ status: 'checking', price: null, product: 'loading', busy: false, error: null });
  });

  it('no store at start: "free", not stuck on "checking"; a store that says "not owned" too', async () => {
    let { u } = freshUnlock();
    kit.connects = false;
    await u.startUnlock();
    expect(u._state().status).toBe('free');
    ({ u } = freshUnlock());
    await u.startUnlock();
    expect(u._state().status).toBe('free');
  });

  it('asks StoreKit for active purchases of this product only, and finishes each one', async () => {
    let { u } = freshUnlock();
    kit.ownedIds = ['some.other.app'];
    await u.startUnlock();
    expect(u.isUnlimited()).toBe(false);
    expect(kit.n!.asked[0]).toEqual({ onlyIncludeActiveItemsIOS: true });
    ({ u } = freshUnlock());
    kit.ownedIds = ['app.plainbill.unlimited'];
    await u.startUnlock();
    expect(u.isUnlimited()).toBe(true);
    expect(kit.calls).toContainEqual(['finishTransaction', { purchase: { productId: 'app.plainbill.unlimited' }, isConsumable: false }]);
  });

  it('starting twice asks the store once; one connection serves every later tap', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    await u.startUnlock();
    expect(kit.n!.asked).toHaveLength(1);
    await u.restore();
    await u.buy();
    expect(kit.n!.init).toBe(1);
    expect(kit.n!.fetch).toBe(1);
  });

  it('a failed connection does not add a second app-return listener when it is tried again', async () => {
    const { u } = freshUnlock();
    const RN = require('react-native') as typeof import('react-native');
    const spy = jest.spyOn(RN.AppState, 'addEventListener').mockImplementation((() => ({ remove() {} })) as never);
    kit.connects = false;
    await u.startUnlock();
    await u.restore();
    expect(kit.n!.init).toBe(3);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toBe('change');
    spy.mockRestore();
  });

  // Rule 42w: a store module that takes the purchase listener but refuses the next one leaves nothing half set up:
  // the tap says "no store" (never hangs or throws for good), and a later try that works has exactly one listener.
  it('42w: a store that refuses its listeners half-way counts as no store, and a retry does not pile up listeners', async () => {
    const { u } = freshUnlock();
    kit.errorListenerThrows = true;
    await u.startUnlock();
    expect(u._state()).toMatchObject({ status: 'free', product: 'failed' });
    await u.buy();
    expect(u._state()).toMatchObject({ busy: false, error: NO_STORE });
    expect(await u.restore()).toBe('failed');
    expect(kit.purchaseListeners).toBe(0);
    kit.errorListenerThrows = false;
    kit.owned = true;
    expect(await u.restore()).toBe('restored');
    expect(kit.purchaseListeners).toBe(1);
  });

  it('a connection that throws counts as no store', async () => {
    const { u } = freshUnlock();
    kit.connects = 'throws';
    await u.startUnlock();
    expect(u._state().product).toBe('failed');
    await u.buy();
    expect(u._state().error).toBe(NO_STORE);
  });

  it('the price: loading while asked, failed when the product is missing or the ask throws', async () => {
    let { u } = freshUnlock();
    kit.products = [{ id: 'some.other.app', displayPrice: '$1.00' }];
    await u.startUnlock();
    expect(u._state().product).toBe('failed');
    expect(u._state().price).toBeNull();
    ({ u } = freshUnlock());
    kit.products = 'throws';
    await u.startUnlock();
    expect(u._state().product).toBe('failed');
    ({ u } = freshUnlock());
    kit.connects = false;
    await u.startUnlock();
    kit.connects = true;
    const asked = u.loadPrice();
    expect(u._state().product).toBe('loading');
    await asked;
    expect(u._state().product).toBe('ready');
  });

  it('buy with no store: plain message, not busy, and no purchase sheet', async () => {
    const { u } = freshUnlock();
    kit.connects = false;
    await u.startUnlock();
    await u.buy();
    expect(u._state()).toMatchObject({ busy: false, error: NO_STORE });
    expect(buys()).toBe(0);
  });

  it('a second tap on Buy while the sheet is up does nothing', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    const first = u.buy();
    expect(u._state()).toMatchObject({ busy: true, error: null });
    await first;
    await u.buy();
    expect(buys()).toBe(1);
  });

  it('Buy failing by throwing: cancel is silent, a lost connection and any other failure are said in plain words', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    kit.buyThrows = { code: 'user-cancelled', message: 'cancelled' };
    await u.buy();
    expect(u._state()).toMatchObject({ busy: false, error: null });
    kit.buyThrows = { code: 'network', message: 'Network down' };
    await u.buy();
    expect(u._state()).toMatchObject({ busy: false, error: NO_STORE });
    u.clearError();
    expect(u._state().error).toBeNull();
    kit.buyThrows = { code: 'purchase-error', message: 'ASDErrorDomain 507' };
    await u.buy();
    expect(u._state().error).toMatch(/^The purchase didn't go through/);
    // a bare throw with nothing in it still shows the plain message
    kit.buyThrows = undefined;
    const iap = require('expo-iap');
    const spy = jest.spyOn(iap, 'requestPurchase').mockRejectedValueOnce(undefined as never);
    await u.buy();
    expect(u._state().busy).toBe(false);
    expect(u._state().error).toMatch(/^The purchase didn't go through/);
    spy.mockRestore();
  });

  it('a throw after the purchase already landed leaves it unlocked with no error', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    const iap = require('expo-iap');
    const spy = jest.spyOn(iap, 'requestPurchase').mockImplementationOnce((async () => {
      kit.onPurchase!({ productId: 'app.plainbill.unlimited' });
      throw { code: 'network', message: 'late' };
    }) as never);
    await u.buy();
    expect(u._state()).toMatchObject({ status: 'owned', busy: false, error: null });
    spy.mockRestore();
  });

  it('a purchase of some other product unlocks nothing', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    kit.onPurchase!({ productId: 'some.other.app' });
    expect(u.isUnlimited()).toBe(false);
  });

  it('a refund shows "free"; a phone that never had it writes nothing to the keychain', async () => {
    let { u } = freshUnlock('1');
    await u.startUnlock();
    expect(u._state().status).toBe('free');
    ({ u } = freshUnlock());
    await u.startUnlock();
    expect(mockSecrets.unlimited).toBeUndefined();
  });

  it('a purchase from the store listener clears busy and any error', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    await u.buy();
    expect(u._state().busy).toBe(true);
    kit.onPurchase!({ productId: 'app.plainbill.unlimited' });
    expect(u._state()).toMatchObject({ status: 'owned', busy: false, error: null });
  });

  it('restore is busy while asking, not after; a later tap asks Apple again', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    const r = u.restore();
    expect(u._state()).toMatchObject({ busy: true, error: null });
    await r;
    expect(u._state().busy).toBe(false);
    await u.restore();
    expect(kit.calls.filter(c => c[0] === 'restorePurchases')).toHaveLength(2);
  });

  it('the app without the store library: free, price failed, buy says no store, restore failed', async () => {
    jest.resetModules();
    jest.doMock('expo-iap', () => {
      throw new Error('not linked');
    }, { virtual: true });
    const u = require('../unlock.native') as typeof import('../unlock.native');
    await u.startUnlock();
    expect(u._state()).toMatchObject({ status: 'free', product: 'failed' });
    await u.buy();
    expect(u._state().error).toBe(NO_STORE);
    expect(await u.restore()).toBe('failed');
  });

  it('the website link the app shows is the real site', () => {
    const c = require('../unlock-common') as typeof import('../unlock-common');
    expect(c.SITE).toBe('https://xapricatex.github.io/plainbill/');
    expect(c.PRIVACY).toBe('https://xapricatex.github.io/plainbill/privacy.html');
  });
});
