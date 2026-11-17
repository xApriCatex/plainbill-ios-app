// Apple's own "enjoying Plainbill?" rating prompt, asked only at a moment that went well: right after the 1st and
// the 5th PDF that really left the phone. Never on first launch, never after a failure or the free limit. Apple
// itself shows it at most 3 times a year and may show nothing; Plainbill never asks in its own words.
import * as StoreReview from 'expo-store-review';
import { AppState } from 'react-native';

import { readText, writeText } from './storage';

const FILE = 'rate.json';
export const ASK_AT = [1, 5];

export const shouldAsk = (sends: number) => ASK_AT.includes(sends);

/** The saved send count: 0 when there is no file yet, null when it can't be read (then nothing is counted or asked). */
async function readCount(): Promise<number | null> {
  try {
    const t = await readText(FILE);
    if (t == null) return 0;
    const n = Number(JSON.parse(t).sends);
    return Number.isInteger(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}

async function countAndMaybeAsk(): Promise<void> {
  const before = await readCount();
  if (before == null) return; // never overwrite a count we couldn't read, so no prompt is asked twice
  const n = before + 1;
  try {
    await writeText(FILE, JSON.stringify({ sends: n }));
  } catch {
    return;
  }
  if (!shouldAsk(n)) return;
  try {
    if (!(await StoreReview.isAvailableAsync())) return;
    // A moment's pause so the share sheet has gone and the person sees their sent invoice first.
    await new Promise(r => setTimeout(r, 1200));
    // Rule 43l: the person may have left the app during the pause; never prompt in the background.
    if (AppState.currentState !== 'active') return;
    await StoreReview.requestReview();
  } catch {
    // A rating prompt is never worth an error message.
  }
}

// Sends are counted one after another, so a send made while the prompt is waiting is still counted.
let queue: Promise<void> = Promise.resolve();

/** Call after a PDF was sent. Counts the send and, at the chosen counts, asks iOS to show its rating prompt. */
export function afterSend(): Promise<void> {
  queue = queue.then(countAndMaybeAsk, countAndMaybeAsk);
  return queue;
}
