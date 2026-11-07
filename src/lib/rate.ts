// Apple's own "enjoying Plainbill?" rating prompt, asked only at a moment that went well: right after the 1st and
// the 5th PDF that really left the phone. Never on first launch, never after a failure or the free limit. Apple
// itself shows it at most 3 times a year and may show nothing; Plainbill never asks in its own words.
import * as StoreReview from 'expo-store-review';

import { readText, writeText } from './storage';

const FILE = 'rate.json';
export const ASK_AT = [1, 5];

export const shouldAsk = (sends: number) => ASK_AT.includes(sends);

let busy = false;

/** Call after a PDF was sent. Counts the send and, at the chosen counts, asks iOS to show its rating prompt. */
export async function afterSend(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    let n = 0;
    try {
      n = Number(JSON.parse((await readText(FILE)) ?? '{}').sends) || 0;
    } catch {
      n = 0;
    }
    n += 1;
    await writeText(FILE, JSON.stringify({ sends: n }));
    if (shouldAsk(n) && (await StoreReview.isAvailableAsync())) {
      // A moment's pause so the share sheet has gone and the person sees their sent invoice first.
      await new Promise(r => setTimeout(r, 1200));
      await StoreReview.requestReview();
    }
  } catch {
    // A rating prompt is never worth an error message.
  } finally {
    busy = false;
  }
}
