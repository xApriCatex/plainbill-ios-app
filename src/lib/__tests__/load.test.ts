/// <reference types="jest" />
/* eslint-disable @typescript-eslint/no-require-imports */
// A saved book that is there but damaged, empty or unreadable locks saving; it is never replaced by an empty book.
const mockFiles: Record<string, string> = {};
let mockReadFails = false;
jest.mock('../storage', () => ({
  readText: async (n: string) => {
    if (mockReadFails) throw new Error('unreadable');
    return n in mockFiles ? mockFiles[n] : null;
  },
  writeText: async (n: string, t: string) => { mockFiles[n] = t; },
  readSecret: async () => null,
  writeSecret: async () => {},
}));

async function load(content: string | null, fails = false) {
  jest.resetModules();
  for (const k of Object.keys(mockFiles)) delete mockFiles[k];
  mockReadFails = fails;
  const store = require('../store') as typeof import('../store');
  const before = content;
  if (content !== null) mockFiles['plainbill.json'] = content;
  await store.init();
  store.createDoc('INV');
  await store.flush();
  return { store, before };
}

describe('loading the saved book', () => {
  for (const [name, content, fails] of [['empty', '', false], ['damaged', '{"busin', false], ['unreadable', 'x', true]] as const) {
    it(`a ${name} file locks saving and is left as it was`, async () => {
      const { store } = await load(content, fails);
      expect(store.getState().loadFailed).toBe(true);
      if (!fails) expect(mockFiles['plainbill.json']).toBe(content);
    });
  }
  it('no file at all is a fresh start that saves', async () => {
    const { store } = await load(null);
    expect(store.getState().loadFailed).toBe(false);
  });
});

describe('41: one damaged record at start-up', () => {
  it('opens everything else, says so, and keeps the file as it was beside the data file', async () => {
    const book = {
      v: 1,
      business: { name: 'Acme', address: '', email: '', phone: '', currency: 'USD', defaultTaxBp: 0, paymentNotes: '', lastInvoiceNo: 2, lastEstimateNo: 0, logo: null },
      clients: [{ id: 1, name: 'Dana', email: '', phone: '', address: '' }],
      docs: [
        { id: 1, kind: 'INV', number: 'INV-0001', clientId: 1, issueDay: 20400, dueDay: 20414, status: 'SENT', taxBp: 0, discountBp: 0, notes: '', fromEstimateId: null, updatedAt: 1, currency: 'USD', snapName: 'Dana', snapEmail: '', snapPhone: '', snapAddress: '' },
        { id: 2, kind: 'INV', number: 42, status: 'SENT' },
      ],
      items: [{ id: 1, docId: 1, position: 1, description: 'Tiling', qtyMilli: 1000, unitCents: 5000 }],
    };
    const text = JSON.stringify(book);
    const { store } = await load(text);
    const s = store.getState();
    expect(s.loadFailed).toBe(false);
    expect(s.repaired).toBe(1);
    expect(s.data.docs.filter(d => d.number === 'INV-0001')).toHaveLength(1);
    expect(s.data.items[0]!.description).toBe('Tiling');
    expect(mockFiles['plainbill.damaged.json']).toBe(text);
    // Saving works again (load() made a new invoice and flushed), and never reuses a number.
    const saved = JSON.parse(mockFiles['plainbill.json']!);
    expect(saved.docs.map((d: { number: string }) => d.number)).toEqual(['INV-0001', 'INV-0003']);
  });
});
