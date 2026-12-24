// Sending a document as a PDF, and the backup and spreadsheet files. Each one ends in exactly one of: done, the
// person closed the sheet, the free limit (invoices only), or a plain-words failure.
import { getLocales } from 'expo-localization';
import { AppState } from 'react-native';

import { confirm } from '../ui/ask';
import { csv, exportBackup } from './backup';
import { errorWords } from './error-words';
import { cacheText, logoBase64, logoDataUri } from './files';
import { invalidReason } from './invalid';
import { blankLine, docTotals, isoDay, nothingOn, type Data, type Doc } from './model';
import { fileName, pdfHtml, shareTitle } from './pdf';
import { pdfFile, shareFile } from './share';
import { canSend, damagedRecords, flush, forgetSend, getState, noteSend, reloadSentIfNeeded, restoreSettled, sentKnown, setStatus, within } from './store';
import { isUnlimited } from './unlock';

/** [unsaved]: the file left the phone, but what that changed (the invoice marked sent) could not be saved yet.
 *  [partial]: it was sent, but damaged records may be missing from it, or it comes to nothing. */
export type Outcome = { result: 'sent' | 'closed' | 'limit' | 'failed'; message?: string; unsaved?: boolean; partial?: boolean };

const NOT_READ = 'Plainbill could not read your saved data, so no file was made.';
const NONE_READ = 'Plainbill could not read any records for this file, so nothing was made.';

/** A line with something on it whose numbers are whole, on [docId] or anywhere. */
const figuresIn = (data: Data, docId?: number) =>
  data.items.some(i => (docId === undefined || i.docId === docId) && !i.review && !blankLine(i));

// Ask before rendering or writing anything. A dismissed home notice is not consent.
async function complete(kind: 'PDF' | 'backup' | 'spreadsheet', docId?: number): Promise<Outcome | null> {
  const { data, loadFailed, era } = getState();
  const count = damagedRecords();
  if (loadFailed) return { result: 'failed', message: NOT_READ };
  if (!count) return null;
  const details = data.clients.some(c => c.name || c.email || c.phone || c.address) ||
    data.business.name || data.business.email || data.business.address || data.business.phone;
  if (!figuresIn(data, docId) && !(kind === 'backup' && details)) return { result: 'failed', message: NONE_READ };
  const yes = await confirm(`Make the ${kind}?`,
    `${count} saved record${count === 1 ? ' was' : 's were'} damaged, so this ${kind} may be incomplete.`, 'Continue');
  if (!yes || era !== getState().era || data !== getState().data) return { result: 'closed' };
  return null;
}

/** Said when the PDF went but the phone refused to save the invoice as sent. */
export const SENT_UNSAVED =
  'The PDF was shared, but the phone could not save that, so after Plainbill closes this document may show as it was before. Free up some space; Plainbill saves it as soon as it can.';

function locale(): string | undefined {
  try {
    return getLocales()[0]?.languageTag;
  } catch {
    return undefined;
  }
}

/** Rule 43ht: what could not be made, then our own reason if there is one; never the phone's raw text. */
const why = (e: unknown, fallback: string) => `${fallback} ${errorWords(e)}`;

/** Ids of documents whose PDF has left the phone this session: those are never thrown away as empty. */
export const sentThisSession = new Set<number>();

const emptyDraft = (data: Data, doc: Doc) => doc.status === 'DRAFT' && nothingOn(doc, data.items, data.business);

/** Why no true PDF of it can be made, to send or to look at: a field in red, or a number lost in a damaged file. */
function unfit(data: Data, docId: number): string | null {
  const red = invalidReason(docId);
  if (red) return red;
  return data.items.some(i => i.docId === docId && i.review)
    ? 'A line on this document lost its price or quantity in a damaged file. Check the marked lines, then send it.'
    : null;
}

/** Why this document cannot be made into a PDF to send yet; null when it can. An empty draft would cost a free send. */
export function notReady(docId: number): string | null {
  const { data } = getState();
  const doc = data.docs.find(d => d.id === docId);
  if (!doc) return 'This document is gone.';
  const stop = unfit(data, docId);
  if (stop) return stop;
  return emptyDraft(data, doc) ? `There is nothing on ${doc.number} yet. Write what you did and the price, then send it.` : null;
}

/** The one place a document becomes a PDF, so what is looked at first is what is sent. */
const makePdf = async (data: Data, doc: Doc) =>
  pdfFile(pdfHtml(data, doc.id, await logoDataUri(data.business.logo), locale()), fileName(doc, data.business.name));

export const PREVIEW_MS = 20_000;

/** The PDF to look at. Nothing leaves the phone, nothing is counted and nothing about the document changes. What Send
 *  would refuse is not shown as what the client gets; only an empty draft may be looked at all the same. */
export async function previewPdf(docId: number, era: number): Promise<{ uri: string } | { message: string }> {
  const { data, era: now, loadFailed } = getState();
  const doc = now === era ? data.docs.find(d => d.id === docId) : undefined;
  if (!doc) return { message: 'This document is gone.' };
  if (loadFailed) return { message: NOT_READ };
  const stop = unfit(data, docId);
  if (stop) return { message: stop };
  if (damagedRecords() && !figuresIn(data, docId) && !emptyDraft(data, doc)) return { message: NONE_READ };
  try {
    return { uri: await within(makePdf(data, doc), PREVIEW_MS) };
  } catch (e) {
    return { message: why(e, 'The PDF could not be made.') };
  }
}

// One send at a time: a second tap (or another invoice) waits its turn, so two sends can never both pass the free limit.
let queue: Promise<unknown> = Promise.resolve();

export function sendPdf(docId: number): Promise<Outcome> {
  // The book this tap was made on: a restore before this send's turn comes (ids start again in another book) stops it.
  const era = getState().era;
  const run = queue.then(() => sendOne(docId, era));
  queue = run.catch(() => undefined);
  return run;
}

/** Rule 43l: the share sheet opens only while Plainbill is on screen; a person who has left gets nothing sent. */
function share(uri: string, name: string, title: string): Promise<boolean> {
  return AppState.currentState === 'active' ? shareFile(uri, name, title) : Promise.resolve(false);
}

async function sendOne(docId: number, tappedEra: number): Promise<Outcome> {
  if (isUnlimited()) void reloadSentIfNeeded();
  else await reloadSentIfNeeded();
  await restoreSettled();
  if (getState().era !== tappedEra) return { result: 'failed', message: 'Your data was replaced by a restore, so nothing was sent. Open the document and send it again.' };
  const data = getState().data;
  const doc = data.docs.find(d => d.id === docId);
  if (!doc) return { result: 'failed', message: 'This document is gone.' };
  const stopped = notReady(docId);
  if (stopped) return { result: 'failed', message: stopped };
  if (damagedRecords() || getState().loadFailed) {
    const stop = await complete('PDF', docId);
    if (stop) return stop;
  }
  // Who this send is about, kept to check against when the share sheet closes: the same record (ids are never
  // reused) in the same book (no restore came between), so a late answer can only ever mark this document.
  const era = getState().era;
  const same = () => {
    const now = getState().data.docs.find(d => d.id === docId);
    return getState().era === era && now != null && now.kind === doc.kind && now.number === doc.number ? now : null;
  };
  // Sending the same invoice again in the same month is free; a fourth new one waits for Unlimited or next month.
  // Unlimited is read now, when this send's turn comes, never kept from the tap (rule 43l): a refund or a purchase
  // that landed while an earlier send waited counts.
  // The month is read once (rule 43t): a share sheet left open over the turn of the month charges the month it was
  // checked against, never the next one.
  const checkedAt = new Date();
  const checkAllowance = (): Outcome | null => {
    if (doc.kind !== 'INV' || isUnlimited()) return null;
    if (!sentKnown()) return { result: 'failed', message: 'The phone would not let Plainbill read its count of free invoices. Unlock the phone and try again.' };
    return canSend(doc.number, false, checkedAt) ? null : { result: 'limit' };
  };
  // A free send needs the count: a keychain still unreadable after asking again could hide the month's sends.
  const initialAllowance = checkAllowance();
  if (initialAllowance) return initialAllowance;
  try {
    // Never send a PDF whose invoice and number are not safely on the phone.
    if (!(await flush())) return { result: 'failed', message: 'The phone could not save this invoice, so it was not sent. Free up some space and try again.' };
    const uri = await makePdf(data, doc);
    // Access is asked again at the last moment before the sheet (a refund while the PDF was being made counts), against
    // the same month as the first check.
    await restoreSettled();
    if (!same() || getState().loadFailed) return { result: 'failed', message: 'This document changed while the PDF was being made. Open it and send it again.' };
    const allowance = checkAllowance();
    if (allowance) return allowance;
    const shared = await share(uri, fileName(doc, data.business.name), shareTitle(doc, data.business.name));
    if (!shared) return { result: 'closed' };
    await restoreSettled();
    if (same()) sentThisSession.add(docId);
    // A draft that has gone to the client is sent (its client details are kept as they were), written at once so
    // the app being closed straight after cannot leave it a draft. Only if it is still the same document.
    if (same()?.status === 'DRAFT') setStatus(docId, 'SENT');
    // The free send is counted now, in memory, so it rides in the same book save as the new status: both land
    // together, and the keychain copy is written after it. A save that fails charges nothing (APP-CHECKLIST rule 41d).
    const charged = doc.kind === 'INV' && !isUnlimited() ? noteSend(doc.number, checkedAt) : null;
    const saved = await flush();
    if (!saved && charged) forgetSend(charged);
    await reloadSentIfNeeded();
    if (!saved) return { result: 'sent', unsaved: true, message: SENT_UNSAVED };
    return damagedRecords() || docTotals(doc, data.items).total === 0n ? { result: 'sent', partial: true } : { result: 'sent' };
  } catch (e) {
    return { result: 'failed', message: why(e, 'The PDF could not be made.') };
  }
}

export async function sendBackup(): Promise<Outcome> {
  const red = invalidReason();
  if (red) return { result: 'failed', message: red };
  try {
    if (!(await flush())) return { result: 'failed', message: 'The phone could not save your latest changes, so no backup was made. Free up some space and try again.' };
    // A backup is only shared when it is whole: the counted free sends were read, and the logo file is there.
    await reloadSentIfNeeded();
    if (!sentKnown()) {
      return { result: 'failed', message: 'The phone would not let Plainbill read its count of free invoices, so no backup was made. Unlock the phone and try again.' };
    }
    const stop = await complete('backup');
    if (stop) return stop;
    const data = getState().data;
    const logo = await logoBase64(data.business.logo);
    if (data.business.logo && logo === null) {
      return { result: 'failed', message: 'Your logo file is missing from the phone, so the backup could not hold it. Choose your logo again (or remove it) in My business, then back up.' };
    }
    const name = `Plainbill backup ${isoDay(getState().today)}.json`;
    const uri = await cacheText(name, exportBackup(data, logo, Date.now(), getState().sent));
    return { result: (await share(uri, name, 'Plainbill backup')) ? 'sent' : 'closed' };
  } catch (e) {
    return { result: 'failed', message: why(e, 'The backup file could not be made.') };
  }
}

export async function sendCsv(): Promise<Outcome> {
  const red = invalidReason();
  if (red) return { result: 'failed', message: red };
  try {
    // Like the PDF and the backup: never hand over a spreadsheet of changes the phone could not save.
    if (!(await flush())) return { result: 'failed', message: 'The phone could not save your latest changes, so no spreadsheet was made. Free up some space and try again.' };
    const stop = await complete('spreadsheet');
    if (stop) return stop;
    const name = `Plainbill invoices ${isoDay(getState().today)}.csv`;
    const uri = await cacheText(name, csv(getState().data));
    return { result: (await share(uri, name, 'Plainbill invoices')) ? 'sent' : 'closed' };
  } catch (e) {
    return { result: 'failed', message: why(e, 'The spreadsheet could not be made.') };
  }
}
