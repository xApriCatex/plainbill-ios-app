// Browser preview only: localStorage stands in for the file and the keychain.
// Storage that cannot be reached is a failed read or write, never "no file yet" (APP-CHECKLIST rule 41a): the store
// then keeps saving off instead of writing a fresh book over records it simply could not see.
import { AppError } from './error-words';
function ls(): Storage {
  // Throws when the browser blocks storage (private mode, blocked site data); undefined outside a browser.
  if (typeof localStorage === 'undefined') throw new AppError('No storage in this browser.');
  return localStorage;
}

export async function readText(name: string, valid?: (text: string) => boolean): Promise<string | null> {
  const raw = ls().getItem(`file:${name}`);
  if (raw !== null && valid && !valid(raw)) {
    ls().setItem(`file:${name}.damaged`, raw);
    throw new Error(`Damaged saved file: ${name}`);
  }
  return raw;
}

/** The browser keeps one copy: it never opens an earlier one. */
export function tookOlderCopy(_name: string): boolean {
  return false;
}
export function clearOlderCopy(_name: string) {}

/** The text of every damaged copy of [name] kept aside. */
export async function readAside(name: string): Promise<string[]> {
  const raw = ls().getItem(`file:${name}.damaged`);
  return raw === null ? [] : [raw];
}

/** Throws when the write fails, like the phone version. */
export async function writeText(name: string, text: string, valid?: (text: string) => boolean): Promise<void> {
  const previous = ls().getItem(`file:${name}`);
  if (previous !== null && valid && !valid(previous)) ls().setItem(`file:${name}.damaged`, previous);
  ls().setItem(`file:${name}`, text);
}

/** The value, null when there is none, or undefined when storage could not be read (like the keychain version). */
export async function readSecret(key: string): Promise<string | null | undefined> {
  try {
    return ls().getItem(`secret:${key}`);
  } catch {
    return undefined;
  }
}

/** True once it is stored. */
export async function writeSecret(key: string, value: string): Promise<boolean> {
  try {
    ls().setItem(`secret:${key}`, value);
    return true;
  } catch {
    return false;
  }
}
