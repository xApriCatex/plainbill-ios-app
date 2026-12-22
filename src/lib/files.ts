// Browser preview only: the logo is kept as a data: URI in the data itself; shared files become downloads.

export async function saveLogo(base64: string, ext: string): Promise<string> {
  const types: Record<string, string> = { jpg: 'image/jpeg', heic: 'image/heic', gif: 'image/gif', webp: 'image/webp' };
  return `data:${types[ext] ?? 'image/png'};base64,${base64}`;
}

export function deleteLogo(_name: string | null) {}

/** Browser preview: logos live inside the data, so there are no files to clear. */
export function clearOldLogos(_keep: string[]) {}

export function logoSrc(name: string | null): string | null {
  return name?.startsWith('data:') ? name : null;
}

export async function logoBase64(name: string | null): Promise<string | null> {
  return name?.startsWith('data:') ? name.slice(name.indexOf(',') + 1) : null;
}

export function mimeOf(name: string): string {
  return name.slice(5, name.indexOf(';')) || 'image/png';
}

export async function logoDataUri(name: string | null): Promise<string | null> {
  return logoSrc(name);
}

export async function cacheText(fileName: string, text: string): Promise<string> {
  return URL.createObjectURL(new Blob([text], { type: fileName.endsWith('.csv') ? 'text/csv' : 'application/json' }));
}

/** Browser preview: shared files are downloads, so there is nothing to clear. */
export function clearOldShares(_now?: number) {}

export async function renameInCache(uri: string, _fileName: string): Promise<string> {
  return uri;
}

export async function readPicked(uri: string): Promise<string> {
  return await (await fetch(uri)).text();
}

export function discardPicked(uri: string) {
  if (uri.startsWith('blob:')) URL.revokeObjectURL(uri);
}
