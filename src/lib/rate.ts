// Apple's own "enjoying Plainbill?" rating prompt, asked only at a moment that went well: right after the first PDF
// that really left the phone, and once more four good sends after that. Never on opening the app, never after a failure
// or the free limit, never in Plainbill's own words. Apple itself shows it at most 3 times a year and may show nothing.
//
// A moment that passes is dropped, never kept waiting: leaving the page or the app, or anything going wrong, ends it,
// and only the next good send earns the prompt again. What is remembered is at which sends a prompt was really asked for.
import * as StoreReview from 'expo-store-review';
import { AppState } from 'react-native';

import { readText, writeText } from './storage';

const FILE = 'rate.json';
const FIRST = 1;
const APART = 4;
const PAUSE = 1200; // lets the share sheet go, so the person sees their sent invoice first
/** How long after the send the prompt still belongs to it. */
const MOMENT = 6000;

/** [sends]: PDFs that left the phone. [asked]: the send counts at which the prompt was asked for (since 1.2.0). */
type Note = { sends: number; asked: number[] };

/** 1.1.1 and before kept only the count, and asked at the 1st and the 5th send: someone updating is not asked for those again. */
export const askedBefore = (sends: number) => [FIRST, FIRST + APART].filter(n => n <= sends);

/** Whether a good send, the [sends]th, is one to ask at. Twice at most. */
export const shouldAsk = (sends: number, asked: readonly number[]) =>
  asked.length === 0 ? sends >= FIRST : asked.length === 1 && sends >= asked[0] + APART;

const count = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;

/** The saved note: nothing counted when there is no file yet, null when it can't be read (then nothing is counted or asked). */
async function read(): Promise<Note | null> {
  try {
    const t = await readText(FILE);
    if (t == null) return { sends: 0, asked: [] };
    const { sends, asked } = JSON.parse(t) as { sends?: unknown; asked?: unknown };
    if (!count(sends)) return null;
    if (asked === undefined) return { sends, asked: askedBefore(sends) };
    return Array.isArray(asked) && asked.every(count) ? { sends, asked } : null;
  } catch {
    return null;
  }
}

/** Whether a PDF has ever left this phone. A note that can't be read still says one has: only a send ever writes it. */
export const everSent = async (): Promise<boolean> => (await read())?.sends !== 0;

/** False when the phone would not keep it. Nothing is held in memory instead, so what is saved is all that counts. */
const write = (n: Note): Promise<boolean> =>
  writeText(FILE, JSON.stringify(n)).then(
    () => true,
    () => false,
  );

/** Two clocks: the steady one stands still while the phone sleeps, and the phone's own can be moved back. */
const clocks = () => ({ steady: performance.now(), phone: Date.now() });

/** The moment of one send. Over once the person leaves the app, even if they are back at once, or it is too long ago. */
function begin() {
  const from = clocks();
  let left = AppState.currentState !== 'active';
  const watch = AppState.addEventListener('change', s => {
    if (s !== 'active') left = true;
  });
  return {
    on: () => {
      const n = clocks();
      return !left && AppState.currentState === 'active' && n.steady - from.steady < MOMENT && n.phone >= from.phone && n.phone - from.phone < MOMENT;
    },
    end: () => watch.remove(),
  };
}

async function countAndMaybeAsk(clean: boolean, on: () => boolean): Promise<void> {
  const before = await read();
  if (!before) return; // never overwrite a note we couldn't read, so no prompt is asked twice
  const note = { ...before, sends: before.sends + 1 };
  if (!(await write(note)) || !clean || !shouldAsk(note.sends, note.asked)) return;
  try {
    if (!(await StoreReview.isAvailableAsync())) return;
    await new Promise(r => setTimeout(r, PAUSE));
    // Rule 41r: everything is looked at again now, after the pause. The note is saved before the prompt, so an app closed
    // under it never asks twice; if the phone refuses the note nothing is asked, and the prompt is still owed.
    if (!on() || !(await write({ ...note, asked: [...note.asked, note.sends] }))) return;
    let shown = false;
    try {
      if (on()) {
        await StoreReview.requestReview();
        shown = true;
      }
    } finally {
      if (!shown) await write(note); // not asked after all: still owed at the next good send
    }
  } catch {
    // A rating prompt is never worth an error message.
  }
}

// Sends are counted one after another, so a send made while the prompt is waiting is still counted.
let queue: Promise<void> = Promise.resolve();

/**
 * Call when a PDF has just been sent. Counts it and, when a prompt is due, asks iOS for it.
 * `clean`: nothing about the send needs attention (all records whole, a real amount). Any other send is counted only.
 * `stillHere`: the person is still looking at what they sent, and nothing has gone wrong since.
 */
export function afterSend(clean = true, stillHere: () => boolean = () => true): Promise<void> {
  const moment = begin();
  const run = () => countAndMaybeAsk(clean, () => moment.on() && stillHere()).finally(moment.end);
  queue = queue.then(run, run);
  return queue;
}
