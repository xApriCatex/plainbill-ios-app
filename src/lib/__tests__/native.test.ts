/// <reference types="jest" />
/* eslint-disable @typescript-eslint/no-require-imports */
// The phone-only parts the web preview fakes: the App Store purchase, the keychain and the two-step file save.

// ---------- shared fakes ----------
const mockSecrets: Record<string, string> = {};
let mockSecretReads: 'ok' | 'broken' = 'ok';
let mockSecretWrites: 'ok' | 'broken' = 'ok';
const mockFiles: Record<string, string> = {};
let mockWriteFails = false;

jest.mock('../storage', () => ({
  readText: async (n: string) => (n in mockFiles ? mockFiles[n] : null),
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
jest.mock('../files', () => ({ saveLogo: (_b: string, ext: string) => `logo.${ext}`, deleteLogo: () => {} }));

function clear(o: Record<string, string>) {
  for (const k of Object.keys(o)) delete o[k];
}
const tick = () => new Promise(r => setTimeout(r, 0));

// ---------- the App Store purchase ----------
type Kit = {
  owned: boolean | 'throws' | 'hang';
  connects: boolean;
  restoreThrows: boolean;
  onPurchase?: (p: { productId: string }) => void;
  onError?: (e: { code: string; message?: string }) => void;
  release?: () => void;
};
const kit: Kit = { owned: false, connects: true, restoreThrows: false };
jest.mock('expo-iap', () => ({
  ErrorCode: { UserCancelled: 'user-cancelled' },
  initConnection: async () => kit.connects,
  getAvailablePurchases: () => {
    if (kit.owned === 'throws') return Promise.reject(new Error('no store'));
    if (kit.owned === 'hang') return new Promise(r => (kit.release = () => r([])));
    return Promise.resolve(kit.owned ? [{ productId: 'app.plainbill.unlimited' }] : []);
  },
  finishTransaction: async () => {},
  restorePurchases: async () => {
    if (kit.restoreThrows) throw new Error('sync failed');
  },
  fetchProducts: async () => [{ id: 'app.plainbill.unlimited', displayPrice: '$4.99' }],
  requestPurchase: async () => {},
  purchaseUpdatedListener: (f: Kit['onPurchase']) => (kit.onPurchase = f),
  purchaseErrorListener: (f: Kit['onError']) => (kit.onError = f),
}), { virtual: true });

function freshUnlock(cached: string | null = null) {
  jest.resetModules();
  clear(mockSecrets);
  mockSecretReads = 'ok';
  mockSecretWrites = 'ok';
  if (cached !== null) mockSecrets.unlimited = cached;
  Object.assign(kit, { owned: false, connects: true, restoreThrows: false, onPurchase: undefined, onError: undefined });
  const SKU = require('../unlock-common').SKU as string;
  const u = require('../unlock.native') as typeof import('../unlock.native');
  return { u, SKU, status: () => (u.isUnlimited() ? 'owned' : 'free') };
}

describe('Unlimited on the phone', () => {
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
    expect(mockSecrets.unlimited).toBe('0');
  });

  it('a new phone with the purchase on the account unlocks without restore', async () => {
    const { u } = freshUnlock();
    kit.owned = true;
    await u.startUnlock();
    expect(u.isUnlimited()).toBe(true);
    expect(mockSecrets.unlimited).toBe('1');
  });

  it('buying unlocks it; cancelling shows no error; a real failure does', async () => {
    const { u } = freshUnlock();
    await u.startUnlock();
    await u.buy();
    kit.onError!({ code: 'user-cancelled' });
    expect(u.isUnlimited()).toBe(false);
    await u.buy();
    kit.onError!({ code: 'network', message: 'Network down' });
    // The error lands on the state the screen reads.
    let seen: string | null = null;
    const { renderHook } = require('@testing-library/react-native');
    const { result } = renderHook(() => u.useUnlock());
    seen = result.current.error;
    expect(seen).toBe('Network down');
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

  it('the price loads, and a missing store marks it failed', async () => {
    let { u } = freshUnlock();
    await u.startUnlock();
    const { renderHook } = require('@testing-library/react-native');
    expect(renderHook(() => u.useUnlock()).result.current.price).toBe('$4.99');
    ({ u } = freshUnlock());
    kit.connects = false;
    await u.startUnlock();
    expect(renderHook(() => u.useUnlock()).result.current.product).toBe('failed');
  });
});

// ---------- the keychain's free-send list, and saving ----------
function freshStore() {
  jest.resetModules();
  clear(mockFiles);
  mockWriteFails = false;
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

// ---------- the two-step file save ----------
describe('the file on the phone', () => {
  type F = { text: string | null; unreadable?: boolean };
  const disk: Record<string, F> = {};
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
          if (disk[this.name]?.unreadable) throw new Error('unreadable');
          return disk[this.name].text as string;
        }
        create() {
          disk[this.name] = { text: '' };
        }
        write(t: string) {
          disk[this.name] = { text: t };
        }
        delete() {
          delete disk[this.name];
        }
        move(to: File) {
          disk[to.name] = disk[this.name];
          delete disk[this.name];
          this.name = to.name;
        }
      }
      return { File, Paths: { document: 'doc' } };
    });
    jest.doMock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => {} }));
    return require('../storage.native') as typeof import('../storage.native');
  }
  beforeEach(() => {
    for (const k of Object.keys(disk)) delete disk[k];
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
});
