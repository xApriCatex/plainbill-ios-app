// Sending a document as a PDF, and the backup and spreadsheet files. Each one ends in exactly one of: done, the
// person closed the sheet, the free limit (invoices only), or a plain-words failure.
import { getLocales } from 'expo-localization';

import { csv, exportBackup } from './backup';
import { cacheText, logoBase64, logoDataUri } from './files';
import { isoDay } from './model';
import { fileName, pdfHtml, shareTitle } from './pdf';
import { pdfFile, shareFile } from './share';
import { canSend, countSend, flush, getState } from './store';

export type Outcome = { result: 'sent' | 'closed' | 'limit' | 'failed'; message?: string };

function locale(): string | undefined {
  try {
    return getLocales()[0]?.languageTag;
  } catch {
    return undefined;
  }
}

const why = (e: unknown, fallback: string) => (e instanceof Error && e.message ? `${fallback} (${e.message})` : fallback);

/** Ids of documents whose PDF has left the phone this session: those are never thrown away as empty. */
export const sentThisSession = new Set<number>();

export async function sendPdf(docId: number, unlimited: boolean): Promise<Outcome> {
  const data = getState().data;
  const doc = data.docs.find(d => d.id === docId);
  if (!doc) return { result: 'failed', message: 'This document is gone.' };
  // Sending the same invoice again in the same month is free; a fourth new one waits for Unlimited or next month.
  if (doc.kind === 'INV' && !canSend(doc.number, unlimited)) return { result: 'limit' };
  try {
    await flush();
    const html = pdfHtml(data, docId, await logoDataUri(data.business.logo), locale());
    const uri = await pdfFile(html, fileName(doc, data.business.name));
    const shared = await shareFile(uri, fileName(doc, data.business.name), shareTitle(doc, data.business.name));
    if (!shared) return { result: 'closed' };
    sentThisSession.add(docId);
    if (doc.kind === 'INV' && !unlimited) countSend(doc.number);
    return { result: 'sent' };
  } catch (e) {
    return { result: 'failed', message: why(e, 'The PDF could not be made.') };
  }
}

export async function sendBackup(): Promise<Outcome> {
  try {
    await flush();
    const data = getState().data;
    const name = `Plainbill backup ${isoDay(getState().today)}.json`;
    const uri = cacheText(name, exportBackup(data, await logoBase64(data.business.logo)));
    return { result: (await shareFile(uri, name, 'Plainbill backup')) ? 'sent' : 'closed' };
  } catch (e) {
    return { result: 'failed', message: why(e, 'The backup file could not be made.') };
  }
}

export async function sendCsv(): Promise<Outcome> {
  try {
    const name = `Plainbill invoices ${isoDay(getState().today)}.csv`;
    const uri = cacheText(name, csv(getState().data));
    return { result: (await shareFile(uri, name, 'Plainbill invoices')) ? 'sent' : 'closed' };
  } catch (e) {
    return { result: 'failed', message: why(e, 'The spreadsheet could not be made.') };
  }
}
