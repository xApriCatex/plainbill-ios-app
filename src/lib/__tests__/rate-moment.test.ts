// Rule 43fx: Apple's prompt belongs to the moment a good send ends. What spoils the moment drops it (it is earned again at the
// next good send), and only a prompt that was really asked for is remembered as asked.
import { AppState } from 'react-native';

import { afterSend } from '../rate';

const mockFiles: Record<string, string> = {};
/** Refuses the writes it says yes to. */
let mockRefuse: (text: string) => boolean = () => false;
jest.mock('../storage', () => ({
  readText: async (n: string) => mockFiles[n] ?? null,
  writeText: async (n: string, t: string) => {
    if (mockRefuse(t)) throw new Error('full');
    mockFiles[n] = t;
  },
}));

const mockPrompt = jest.fn();
jest.mock('expo-store-review', () => ({
  isAvailableAsync: async () => true,
  requestReview: async () => mockPrompt(JSON.parse(mockFiles['rate.json'])),
}));

const saved = () => JSON.parse(mockFiles['rate.json'] ?? 'null');
const app = AppState as unknown as { currentState: string; addEventListener: jest.Mock };
let change: (s: string) => void;

/** One send, and what happens in the pause before the prompt. */
async function send(clean?: boolean, during?: () => void, stillHere?: () => boolean) {
  const done = afterSend(clean, stillHere);
  await jest.advanceTimersByTimeAsync(600);
  during?.();
  await jest.advanceTimersByTimeAsync(2000);
  await done;
}

beforeEach(() => {
  jest.useFakeTimers();
  for (const k of Object.keys(mockFiles)) delete mockFiles[k];
  mockRefuse = () => false;
  mockPrompt.mockReset();
  app.currentState = 'active';
  const heard = new Set<(s: string) => void>();
  change = s => {
    app.currentState = s;
    heard.forEach(l => l(s));
  };
  app.addEventListener.mockImplementation((_: string, l: (s: string) => void) => {
    heard.add(l);
    return { remove: () => heard.delete(l) };
  });
});
afterEach(() => jest.useRealTimers());

it('asks at the first good send, with the note saved before the prompt is shown', async () => {
  await send();
  expect(mockPrompt.mock.calls).toEqual([[{ sends: 1, asked: [1] }]]);
});

it('asks twice at most, four sends apart', async () => {
  for (let k = 0; k < 30; k++) await send();
  expect(saved()).toEqual({ sends: 30, asked: [1, 5] });
  expect(mockPrompt).toHaveBeenCalledTimes(2);
});

it('fault A: leaving the app in the pause drops the prompt, even when they are back before it ends', async () => {
  await send(true, () => {
    change('background');
    change('active');
  });
  expect(mockPrompt).not.toHaveBeenCalled();
  expect(saved()).toEqual({ sends: 1, asked: [] });
  await jest.advanceTimersByTimeAsync(60_000); // and it never turns up later by itself
  expect(mockPrompt).not.toHaveBeenCalled();
  await send();
  expect(mockPrompt).toHaveBeenCalledTimes(1); // earned again
});

it('fault A: leaving the page in the pause drops it, and the next good send earns it', async () => {
  let here = true;
  await send(true, () => (here = false), () => here);
  expect(mockPrompt).not.toHaveBeenCalled();
  await send();
  expect(saved()).toEqual({ sends: 2, asked: [2] });
  expect(mockPrompt).toHaveBeenCalledTimes(1);
});

it('a prompt first asked for late keeps its distance from the second one', async () => {
  await send(true, undefined, () => false);
  await send(true, undefined, () => false);
  await send(true, undefined, () => false);
  for (let k = 4; k <= 12; k++) await send();
  expect(saved().asked).toEqual([4, 8]);
});

it('a phone put away during the pause is not met by the prompt when it wakes', async () => {
  await send(true, () => jest.setSystemTime(Date.now() + 3_600_000));
  expect(mockPrompt).not.toHaveBeenCalled();
  expect(saved().asked).toEqual([]);
});

it('fault B: when the phone refuses to note it, nothing is asked and it is still owed', async () => {
  mockRefuse = t => JSON.parse(t).asked.length > 0;
  await send();
  expect(mockPrompt).not.toHaveBeenCalled();
  expect(saved()).toEqual({ sends: 1, asked: [] });
  mockRefuse = () => false;
  await send();
  expect(mockPrompt).toHaveBeenCalledTimes(1);
});

it('fault B: when the count itself is refused, nothing is asked and the first send is still to come', async () => {
  mockRefuse = () => true;
  await send();
  expect(mockPrompt).not.toHaveBeenCalled();
  mockRefuse = () => false;
  await send();
  expect(saved()).toEqual({ sends: 1, asked: [1] });
  expect(mockPrompt).toHaveBeenCalledTimes(1);
});

it('fault B: a phone with room again a moment later still asks nothing for a send it could not count', async () => {
  mockRefuse = t => JSON.parse(t).asked.length === 0;
  await send();
  expect(mockPrompt).not.toHaveBeenCalled();
  expect(saved()).toBeNull();
});

it('fault B: a prompt the phone could not show is not remembered as asked', async () => {
  mockPrompt.mockImplementationOnce(() => {
    throw new Error('no scene');
  });
  await send();
  expect(saved()).toEqual({ sends: 1, asked: [] });
  await send();
  expect(saved()).toEqual({ sends: 2, asked: [2] });
});

it('fault C: a send that needs attention is counted but earns nothing', async () => {
  await send(false);
  expect(saved()).toEqual({ sends: 1, asked: [] });
  expect(mockPrompt).not.toHaveBeenCalled();
  await send(true);
  expect(mockPrompt).toHaveBeenCalledTimes(1);
});

it.each([
  [1, [5]],
  [3, [5]],
  [4, [5]],
  [5, []],
  [40, []],
])('someone updating from 1.1.1 after %i sends is asked only for what is still owed: %j', async (sends, want) => {
  mockFiles['rate.json'] = JSON.stringify({ sends });
  for (let k = 0; k < 8; k++) await send();
  expect(mockPrompt.mock.calls.map(([n]) => n.sends)).toEqual(want);
});

it('a note that makes no sense is left alone and nothing is asked', async () => {
  for (const bad of ['{"sends":1,"asked":"x"}', '{"sends":1,"asked":[null]}', '{"sends":-1}', 'null']) {
    mockFiles['rate.json'] = bad;
    await send();
    expect(mockFiles['rate.json']).toBe(bad);
  }
  expect(mockPrompt).not.toHaveBeenCalled();
});
