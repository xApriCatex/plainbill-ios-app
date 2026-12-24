// What a document's buttons do, shared by its "More" menu and the card shown once it is sent, so both ask the same
// questions first.
import type { useRouter } from 'expo-router';

import { invalidReason } from '@/lib/invalid';
import { docLink, type Doc, type Status } from '@/lib/model';
import * as store from '@/lib/store';

import { notify } from './ask';
import { haptic } from './theme';

type Router = ReturnType<typeof useRouter>;

/** The document a button was drawn for, as it is now; undefined once it is gone, or another book is open (rule 43cj). */
export function current(doc: Doc, era: number): Doc | undefined {
  const s = store.getState();
  return s.era === era && !s.loadFailed
    ? s.data.docs.find(d => d.id === doc.id && d.kind === doc.kind && d.number === doc.number)
    : undefined;
}

/** Rule 43df: a field shown in red stops everything that uses the saved values, with the reason. */
export function stoppedByRed(id: number): boolean {
  const red = invalidReason(id);
  if (!red) return false;
  haptic.no();
  notify(red);
  return true;
}

/** Marks it, unless a red field or a change underneath stops that. True when it was marked. */
export function mark(doc: Doc, era: number, status: Status): boolean {
  if (!current(doc, era) || (status !== 'DRAFT' && stoppedByRed(doc.id))) return false;
  store.setStatus(doc.id, status);
  haptic.decide();
  return true;
}

export function turnIntoInvoice(estimate: Doc, era: number, router: Router) {
  if (!current(estimate, era) || stoppedByRed(estimate.id)) return;
  const next = store.convertToInvoice(estimate.id);
  if (next != null) router.replace({ pathname: '/doc/[id]', params: docLink(next, store.getState().era) });
  else if (!store.numbersLeft('INV')) notify('No numbers left', store.NUMBERS_FULL);
}
