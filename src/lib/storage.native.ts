// On the phone: marks live in a file in the app's own documents folder; the daily count lives in the keychain.
import { Directory, File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';

const pause = (ms: number) => new Promise(r => setTimeout(r, ms));

// Not-found wording, or Apple's own not-found codes with their domain (a bare "Code=4" can be POSIX's interrupted call).
const NOT_FOUND = /no such file|does not exist|ENOENT|NSCocoaErrorDomain Code=(?:4|260)\b|NSPOSIXErrorDomain Code=2\b/i;

/** Whether the documents folder lists the file; undefined when the folder itself cannot be listed. */
function listed(name: string): boolean | undefined {
  try {
    return new Directory(Paths.document).list().some(x => x.name === name);
  } catch {
    return undefined;
  }
}

/** One file's text, null when it is not there; a few tries before a read error is passed on. */
async function readOne(name: string): Promise<string | null> {
  let failure: unknown = null;
  for (let i = 0; i < 3; i++) {
    try {
      const f = new File(Paths.document, name);
      if (f.exists) return await f.text();
      // "exists" is also false for a file iOS will not let the app read (expo-file-system checks permission first).
      // Only a clear "not there" answer is null: the folder listing does not have it, or (when the folder cannot be
      // listed) the error says the file does not exist. Any other failure (a refused read, a damaged or locked file,
      // NSCocoaErrorDomain 257) is an error, so the older copy is never opened over the newer book.
      try {
        return await f.text();
      } catch (e) {
        const there = listed(name);
        if (there === false) return null;
        if (there === undefined && NOT_FOUND.test(e instanceof Error ? e.message : String(e))) return null; // raw-ok: read, not shown
        throw e;
      }
    } catch (e) {
      failure = e;
      await pause(150 * (i + 1));
    }
  }
  throw failure;
}

const fileJobs = new Map<string, Promise<unknown>>();

function inOrder<T>(name: string, job: () => Promise<T>): Promise<T> {
  const run = (fileJobs.get(name) ?? Promise.resolve()).then(job);
  fileJobs.set(name, run.catch(() => undefined));
  return run;
}

type Validator = (text: string) => boolean;

// The notice that an earlier copy was opened is written to the phone before the damaged main file is moved aside, so a
// stop in between still shows it at the next launch; it stays until the person reads it (Codex 1.0.3 re-read).
const olderMark = (name: string) => `${name}.older-opened`;
/** True while readText has opened an earlier copy of [name] because the main file was damaged, until cleared. */
export function tookOlderCopy(name: string): boolean {
  try {
    return new File(Paths.document, olderMark(name)).exists;
  } catch {
    return false;
  }
}
export function clearOlderCopy(name: string) {
  try {
    const f = new File(Paths.document, olderMark(name));
    if (f.exists) f.delete();
  } catch {}
}
async function markOlderCopy(name: string) {
  const f = new File(Paths.document, olderMark(name));
  if (!f.exists) f.create();
  await f.write('1');
}

async function archive(name: string, raw: string, move: boolean) {
  // A slot whose read fails or never answers counts as taken: its file is left alone and the next number is tried.
  for (let n = 0; n < 100; n++) {
    const copy = `${name}.damaged-${n}`;
    const before = await timed(readOne(copy), PREFLIGHT_MS).catch(() => undefined);
    if (before === undefined) continue;
    if (before === null) {
      if (move) await new File(Paths.document, name).move(new File(Paths.document, copy));
      else await swapText(copy, raw);
      return;
    }
    if (!move && before === raw) return;
  }
  throw new Error(`No free slot to keep a damaged copy of ${name}`);
}

export async function readText(name: string, valid?: Validator): Promise<string | null> {
  // Reads overlap so a retry can escape a stalled read. Moves and archives share the writer's queue.
  const before = fileJobs.get(name);
  if (before) await before;
  const damaged: { name: string; raw: string }[] = [];
  for (const path of [name, `${name}.swap`, `${name}.old`]) {
    // An I/O failure does not establish corruption. Leave both copies untouched in that case.
    const raw = await readOne(path);
    if (fileJobs.get(name) !== before) return readText(name, valid);
    if (raw === null) continue;
    if (valid && !valid(raw)) {
      damaged.push({ name: path, raw });
      continue;
    }
    // The main file was damaged and an earlier copy opened instead: the caller says so (Codex 1.0.3 read).
    const older = path !== name && damaged.some(copy => copy.name === name);
    if (damaged.length) await inOrder(name, async () => {
      if (older) await markOlderCopy(name);
      for (const copy of damaged) await archive(copy.name, copy.raw, true);
    });
    return raw;
  }
  if (!damaged.length) return null;
  await inOrder(name, async () => {
    await Promise.allSettled(damaged.map(copy => archive(copy.name, copy.raw, false)));
  });
  throw new Error(`Damaged saved file: ${name}`);
}

/** The text of every damaged copy of [name] kept aside (43ew): the logos they name are still wanted. A copy that cannot
 *  be read throws, so the caller removes nothing. */
export async function readAside(name: string): Promise<string[]> {
  const copies = new Directory(Paths.document).list().filter(x => x.name.startsWith(`${name}.`) && /\.damaged-\d+$/.test(x.name));
  return Promise.all(copies.map(async x => (await readOne(x.name)) ?? ''));
}

/** Writes a temporary file, moves the current file aside, swaps the new one in, then drops the old one. Whenever
 *  the app is stopped, either the main file or the ".old" copy is complete, and readText falls back to the copy.
 *  Throws when the write fails (a full phone, say), so the caller can keep the change and try again. */
export function writeText(name: string, text: string, valid?: Validator): Promise<void> {
  return inOrder(name, () => swapText(name, text, valid));
}

const PREFLIGHT_MS = 8000;
function timed<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((res, rej) => {
    const t = setTimeout(() => rej(new Error('read timed out')), ms);
    (t as { unref?: () => void }).unref?.();
    p.then(
      v => {
        clearTimeout(t);
        res(v);
      },
      e => {
        clearTimeout(t);
        rej(e);
      },
    );
  });
}

async function swapText(name: string, text: string, valid?: Validator): Promise<void> {
  const oldName = `${name}.old`;
  const swapName = `${name}.swap`;
  // A copy whose read never answers counts as unreadable (kept aside, never deleted), so a save cannot wait forever.
  const existing = (path: string) => timed(readOne(path), PREFLIGHT_MS).catch(() => undefined);
  const [main, spare, held] = await Promise.all([
    valid ? existing(name) : null,
    existing(oldName),
    existing(swapName),
  ]);
  if (valid) {
    if (typeof spare === 'string' && !valid(spare)) await archive(oldName, spare, false);
    if (typeof held === 'string' && !valid(held)) await archive(swapName, held, false);
    if (typeof main === 'string' && !valid(main)) {
      const goodSpare = [spare, held].some(raw => typeof raw === 'string' && valid(raw));
      // Without a healthy fallback, leave a damaged record in the recovery path until the new file commits.
      await archive(name, main, goodSpare);
    }
  }
  const tmp = new File(Paths.document, `${name}.tmp`);
  if (tmp.exists) tmp.delete();
  tmp.create();
  await tmp.write(text);
  const f = new File(Paths.document, name);
  const old = new File(Paths.document, oldName);
  const swap = new File(Paths.document, swapName);
  let keepOld = spare === undefined;
  let keepSwap = held === undefined;
  if (f.exists || main === undefined) {
    if (swap.exists || keepSwap) await archive(swapName, held ?? '', true);
    if (old.exists || keepOld) {
      await f.move(swap);
      keepSwap = main === undefined;
    } else {
      await f.move(old);
      keepOld = main === undefined;
      keepSwap = false;
    }
  }
  await tmp.move(new File(Paths.document, name));
  // The commit is complete. A leftover spare is safe to retry on the next write.
  try {
    if (!keepOld && old.exists) old.delete();
    if (!keepSwap && swap.exists) swap.delete();
  } catch {}
}

// A keychain call that never answers (the phone locked mid-call, say) counts as a failed one after this long, so it
// can never hold the start screen, a restore or a send (the callers treat "could not read" and "not saved" already).
const KEYCHAIN_MS = 6000;
function limited<T>(work: (gaveUp: () => boolean) => Promise<T>, fallback: T): Promise<T> {
  let late = false;
  const p = work(() => late);
  return new Promise<T>(res => {
    const t = setTimeout(() => {
      late = true; // no further tries once the caller has been answered, so an old write never lands after a newer one
      res(fallback);
    }, KEYCHAIN_MS);
    (t as { unref?: () => void }).unref?.();
    p.then(
      v => {
        clearTimeout(t);
        res(v);
      },
      () => {
        clearTimeout(t);
        res(fallback);
      },
    );
  });
}

/** The keychain value, null when there is none, or undefined when the keychain could not be read (after retries). */
export function readSecret(key: string): Promise<string | null | undefined> {
  return limited(gaveUp => readSecretTries(key, gaveUp), undefined);
}

async function readSecretTries(key: string, gaveUp: () => boolean): Promise<string | null | undefined> {
  for (let i = 0; i < 3 && !gaveUp(); i++) {
    try {
      return await SecureStore.getItemAsync(key);
    } catch {
      await pause(150 * (i + 1));
    }
  }
  return undefined;
}

/** True once the keychain has it. */
export function writeSecret(key: string, value: string): Promise<boolean> {
  // Keep the in-flight native operation in the queue even after the caller times out.
  return limited(gaveUp => inOrder(`keychain:${key}`, () => writeSecretTries(key, value, gaveUp)), false);
}

async function writeSecretTries(key: string, value: string, gaveUp: () => boolean): Promise<boolean> {
  for (let i = 0; i < 3 && !gaveUp(); i++) {
    try {
      await SecureStore.setItemAsync(key, value);
      return true;
    } catch {
      await pause(150 * (i + 1));
    }
  }
  return false;
}
