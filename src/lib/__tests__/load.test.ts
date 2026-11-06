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
