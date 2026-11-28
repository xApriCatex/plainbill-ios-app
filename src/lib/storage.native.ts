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
        if (there === undefined && NOT_FOUND.test(e instanceof Error ? e.message : String(e))) return null;
        throw e;
      }
    } catch (e) {
      failure = e;
      await pause(150 * (i + 1));
    }
  }
  throw failure;
}

export async function readText(name: string): Promise<string | null> {
  // The main file is the truth whenever it is there: the previous copy is read only when the main file is missing
  // (the app was stopped between the two steps of a save). A main file that cannot be read throws, so the store locks
  // saving; it never opens the older copy instead and then saves that over the newer book (APP-CHECKLIST rule 9).
  const main = await readOne(name);
  if (main !== null) return main;
  return await readOne(`${name}.old`);
}

/** Writes a temporary file, moves the current file aside, swaps the new one in, then drops the old one. Whenever
 *  the app is stopped, either the main file or the ".old" copy is complete, and readText falls back to the copy.
 *  Throws when the write fails (a full phone, say), so the caller can keep the change and try again. */
export async function writeText(name: string, text: string): Promise<void> {
  const tmp = new File(Paths.document, `${name}.tmp`);
  if (tmp.exists) tmp.delete();
  tmp.create();
  await tmp.write(text);
  const f = new File(Paths.document, name);
  const old = new File(Paths.document, `${name}.old`);
  if (f.exists) {
    if (old.exists) old.delete();
    await f.move(old);
  }
  await tmp.move(new File(Paths.document, name));
  if (old.exists) old.delete();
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
  return limited(gaveUp => writeSecretTries(key, value, gaveUp), false);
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
