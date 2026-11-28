/// <reference types="jest" />
/* eslint-disable @typescript-eslint/no-require-imports */
// Rule 43fa: a start-up read that never answers must not hold the splash. Past the limit the book opens locked
// (Try again), never as an empty book that could overwrite the real one.
let mockHang: 'file' | 'secret' | null = null;
const mockFiles: Record<string, string> = {};
jest.mock('../storage', () => ({
  readText: (n: string) => (mockHang === 'file' ? new Promise(() => {}) : Promise.resolve(n in mockFiles ? mockFiles[n] : null)),
  writeText: async (n: string, t: string) => { mockFiles[n] = t; },
  readSecret: () => (mockHang === 'secret' ? new Promise(() => {}) : Promise.resolve(null)),
  writeSecret: async () => {},
}));

async function start(hang: 'file' | 'secret') {
  jest.resetModules();
  jest.useFakeTimers();
  mockHang = hang;
  mockFiles['plainbill.json'] = JSON.stringify({ v: 1, business: { name: 'Acme' }, clients: [], docs: [], items: [] });
  const store = require('../store') as typeof import('../store');
  const done = store.init();
  await jest.advanceTimersByTimeAsync(store.START_READ_MS + 100);
  await done;
  jest.useRealTimers();
  return store;
}

describe('43fa: start-up reads have a time limit', () => {
  it('a data file read that never answers opens the app locked, not empty', async () => {
    const store = await start('file');
    expect(store.getState().ready).toBe(true);
    expect(store.getState().loadFailed).toBe(true);
    expect(mockFiles['plainbill.json']).toContain('Acme');
  });
  it('a keychain read that never answers still opens the app', async () => {
    const store = await start('secret');
    expect(store.getState().ready).toBe(true);
    expect(store.getState().loadFailed).toBe(false);
  });
});
