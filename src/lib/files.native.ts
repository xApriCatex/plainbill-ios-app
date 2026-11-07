// On the phone: the logo lives as a file in the app's documents folder; files to share are made in the cache folder.
import { File, Paths } from 'expo-file-system';

/** Saves a logo picture (base64) and returns its file name. */
export function saveLogo(base64: string, ext: string): string {
  const name = `logo-${Date.now()}.${ext.replace(/[^a-z0-9]/gi, '') || 'png'}`;
  const f = new File(Paths.document, name);
  if (f.exists) f.delete();
  f.create();
  f.write(base64, { encoding: 'base64' });
  return name;
}

export function deleteLogo(name: string | null) {
  if (!name) return;
  try {
    const f = new File(Paths.document, name);
    if (f.exists) f.delete();
  } catch {}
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
export function cacheText(fileName: string, text: string): string {
  const f = new File(Paths.cache, fileName);
  if (f.exists) f.delete();
  f.create();
  f.write(text);
  return f.uri;
}

/** Gives a printed PDF its proper name, so the email attachment reads "Invoice INV-0001 Acme.pdf". */
export function renameInCache(uri: string, fileName: string): string {
  const src = new File(uri);
  const dest = new File(Paths.cache, fileName);
  if (dest.exists) dest.delete();
  src.move(dest);
  return dest.uri;
}

export async function readPicked(uri: string): Promise<string> {
  return await new File(uri).text();
}
