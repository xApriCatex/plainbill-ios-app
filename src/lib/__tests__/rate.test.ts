// The rating prompt's send counter: every send counted (even during the prompt's pause), asked only at 1 and 5,
// and a counter that can't be read is left alone rather than reset (which would ask a second "first" time).
const mockFiles: Record<string, string> = {};
let mockReadFails = false;
jest.mock('../storage', () => ({
  readText: async (n: string) => {
    if (mockReadFails) throw new Error('read');
    return mockFiles[n] ?? null;
  },
  writeText: async (n: string, t: string) => {
    mockFiles[n] = t;
  },
}));
const mockAsked: number[] = [];
jest.mock('expo-store-review', () => ({
  isAvailableAsync: async () => true,
  requestReview: async () => {
    mockAsked.push(JSON.parse(mockFiles['rate.json']).sends);
  },
}));

import { afterSend } from '../rate';

const sends = () => JSON.parse(mockFiles['rate.json'] ?? '{"sends":0}').sends;

beforeEach(() => {
  for (const k of Object.keys(mockFiles)) delete mockFiles[k];
  mockAsked.length = 0;
  mockReadFails = false;
});

test('sends made while the prompt waits are all counted; asked at 1 and 5 only', async () => {
  const all = [1, 2, 3, 4, 5, 6].map(() => afterSend()); // all at once, as rapid sends would
  await Promise.all(all);
  expect(sends()).toBe(6);
  expect(mockAsked).toEqual([1, 5]);
}, 10000);

test('an unreadable counter is not reset and nothing is asked', async () => {
  mockFiles['rate.json'] = JSON.stringify({ sends: 1 });
  mockReadFails = true;
  await afterSend();
  expect(sends()).toBe(1);
  expect(mockAsked).toEqual([]);
});

test('a damaged counter file is left alone', async () => {
  mockFiles['rate.json'] = '{oops';
  await afterSend();
  expect(mockFiles['rate.json']).toBe('{oops');
  expect(mockAsked).toEqual([]);
});

test('43l: no rating prompt once the person has left the app during the pause', async () => {
  const RN = require('react-native') as { AppState: { currentState: string } };
  const ask = afterSend(); // the first send: a prompt is due after the pause
  RN.AppState.currentState = 'background';
  try {
    await ask;
  } finally {
    RN.AppState.currentState = 'active';
  }
  expect(sends()).toBe(1);
  expect(mockAsked).toEqual([]);
}, 10000);
