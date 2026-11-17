// On the phone: marks live in a file in the app's own documents folder; the daily count lives in the keychain.
import { File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';

export async function readText(name: string): Promise<string | null> {
  // The main file, or the previous copy if the app was stopped between the two steps of a save. A file that is
  // there but cannot be read throws, so the store locks saving instead of treating it as a fresh start and
  // writing an empty book over it (APP-CHECKLIST rule 9).
  let failure: unknown = null;
  for (const n of [name, `${name}.old`]) {
    try {
      const f = new File(Paths.document, n);
      if (f.exists) return await f.text();
    } catch (e) {
      failure = e;
    }
  }
  if (failure) throw failure;
  return null;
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

const pause = (ms: number) => new Promise(r => setTimeout(r, ms));

/** The keychain value, null when there is none, or undefined when the keychain could not be read (after retries). */
export async function readSecret(key: string): Promise<string | null | undefined> {
  for (let i = 0; i < 3; i++) {
    try {
      return await SecureStore.getItemAsync(key);
    } catch {
      await pause(150 * (i + 1));
    }
  }
  return undefined;
}

/** True once the keychain has it. */
export async function writeSecret(key: string, value: string): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    try {
      await SecureStore.setItemAsync(key, value);
      return true;
    } catch {
      await pause(150 * (i + 1));
    }
  }
  return false;
}
