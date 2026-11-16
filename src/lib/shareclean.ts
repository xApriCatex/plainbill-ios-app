// Which shared-file copies to clear (APP-CHECKLIST rule 42p). Every PDF, backup or spreadsheet handed to the share
// sheet is written to its own folder in the cache, named by the time it was made, so an app still reading an earlier
// one never finds it gone. Folders more than a day old are cleared when the app opens and before each new share
// (the same day as Android Plainbill). A clock moved back by more than a day clears them too, rather than keeping
// them until the clock catches up.
export const SHARE_KEEP_MS = 86_400_000;

/** True when a folder in the share cache should be deleted at `now` (ms). Anything not named by a time goes. */
export function staleShare(folder: string, now: number): boolean {
  if (!/^\d{1,15}$/.test(folder)) return true;
  return Math.abs(now - Number(folder)) > SHARE_KEEP_MS;
}

/** Copies earlier versions left loose in the cache folder itself: PDFs, spreadsheets and backups. */
export function legacyShare(name: string): boolean {
  return /\.(pdf|csv)$/i.test(name) || /^Plainbill backup .*\.json$/i.test(name);
}
