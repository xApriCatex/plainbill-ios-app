// On the phone: the logo lives as a file in the app's documents folder; files to share are made in the cache folder.
import { Directory, File, Paths } from 'expo-file-system';

import { legacyShare, staleShare } from './shareclean';

/** Saves a logo picture (base64) and returns its file name. */
export async function saveLogo(base64: string, ext: string): Promise<string> {
  const name = `logo-${Date.now()}.${ext.replace(/[^a-z0-9]/gi, '') || 'png'}`;
  const f = new File(Paths.document, name);
  if (f.exists) f.delete();
  f.create();
  await f.write(base64, { encoding: 'base64' });
  return name;
}

export function deleteLogo(name: string | null) {
  if (!name) return;
  const folder = new Directory(Paths.document);
  const file = folder.list().find(entry => entry instanceof File && entry.name === name);
  file?.delete();
}

/**
 * Rule 42w: removes logo files nothing uses any more: an old logo whose delete failed, or a new one saved just before
 * the app closed without keeping it. Read from the disk at each launch, so a failed delete is retried after a restart;
 * names carry the time they were saved, so a newer logo never shares an old one's name.
 */
export function clearOldLogos(keep: string[]) {
  for (const e of new Directory(Paths.document).list()) {
    if (!(e instanceof File) || !/^logo-\d+\.[a-z0-9]+$/i.test(e.name) || keep.includes(e.name)) continue;
    try {
      e.delete();
    } catch {}
  }
}

/** What an <Image> can show. */
export function logoSrc(name: string | null): string | null {
  if (!name) return null;
  const f = new File(Paths.document, name);
  return f.exists ? f.uri : null;
}

export async function logoBase64(name: string | null): Promise<string | null> {
  if (!name) return null;
  const f = new File(Paths.document, name);
  return f.exists ? await f.base64() : null;
}

export function mimeOf(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase();
  const types: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', heic: 'image/heic', gif: 'image/gif', webp: 'image/webp' };
  return (ext && types[ext]) || 'image/png';
}

/** A data: URI of the logo, for the PDF (printing cannot read files from the page). */
export async function logoDataUri(name: string | null): Promise<string | null> {
  const b = await logoBase64(name);
  return b && name ? `data:${mimeOf(name)};base64,${b}` : null;
}

/** Writes text to a file named [fileName] in the cache folder and returns its address, for the share sheet. */
export async function cacheText(fileName: string, text: string): Promise<string> {
  const f = new File(shareFolder(), fileName);
  if (f.exists) f.delete();
  f.create();
  await f.write(text);
  return f.uri;
}

/** Gives a printed PDF its proper name, so the email attachment reads "Invoice INV-0001 Acme.pdf". */
export async function renameInCache(uri: string, fileName: string): Promise<string> {
  const src = new File(uri);
  const dest = new File(shareFolder(), fileName);
  if (dest.exists) dest.delete();
  await src.move(dest);
  return dest.uri;
}

/** Deletes shared-file copies more than a day old (rule 42p), and any loose copies an earlier version left. */
// Rule 42w: each copy is tried on its own, so one an app still holds open never stops the rest going. Nothing needs
// noting for after a restart: what is old is read from the disk each time, and every share has its own new folder, so a
// newer file can never sit under an old one's name.
export function clearOldShares(now = Date.now()) {
  const drop = (e: { delete(): void }) => {
    try {
      e.delete();
    } catch {}
  };
  const root = new Directory(Paths.cache, 'share');
  if (root.exists) for (const e of root.list()) if (staleShare(e.name, now)) drop(e);
  for (const e of new Directory(Paths.cache).list()) if (e instanceof File && legacyShare(e.name)) drop(e);
}

/** A fresh folder in the cache for one shared file, after clearing the old ones. */
function shareFolder(now = Date.now()): Directory {
  try {
    clearOldShares(now);
  } catch {
    // Clearing is housekeeping: a file that cannot be removed now goes next time, and never stops a send.
  }
  const d = new Directory(Paths.cache, 'share', String(now));
  d.create({ intermediates: true, idempotent: true });
  return d;
}

export async function readPicked(uri: string): Promise<string> {
  return await new File(uri).text();
}

// Never delete the original in Files or Photos, only a copy in our own cache.
export function discardPicked(uri: string) {
  try {
    const file = new File(uri);
    const cache = Paths.cache.uri.replace(/\/$/, '') + '/';
    if (file.uri.startsWith(cache) && file.exists) file.delete();
  } catch {
    // The system can reclaim cache files that are still in use.
  }
}
