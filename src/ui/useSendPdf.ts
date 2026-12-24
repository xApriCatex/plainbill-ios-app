// The Send PDF button, on the document and on its preview: what is checked first, and what is said for each way it ends.
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState, type RefObject } from 'react';

import { invalidReason } from '@/lib/invalid';
import { issued } from '@/lib/model';
import { afterSend, everSent } from '@/lib/rate';
import { notReady, sendPdf, sentThisSession, type Outcome } from '@/lib/send';
import { counted } from '@/lib/sends';
import * as store from '@/lib/store';
import { getState } from '@/lib/store';

import { askText, notify } from './ask';
import { haptic } from './theme';

/** Whether a PDF has really gone out before: this session, by the phone's own count of them, or by a free send counted for
 *  a document in this book (a backup from another phone). A document marked Sent or Paid by hand is not one. */
async function sentBefore(): Promise<boolean> {
  const { data, sent } = getState();
  return sentThisSession.size > 0 || data.docs.some(d => issued(d) && counted(sent, d.number)) || store.within(everSent()).catch(() => true);
}

/**
 * Asked before the very first PDF goes out, while there is no name to put on it: a client cannot tell who a nameless
 * invoice is from. False when the person backs out. Anyone who has sent one before has chosen, and is not asked.
 */
async function named(era: number): Promise<boolean> {
  const { data, loadFailed } = getState();
  if (loadFailed || data.business.name.trim() || (await sentBefore())) return true;
  if (getState().era !== era) return false;
  const name = await askText(
    'What name goes on it?',
    'Your name or your business name, at the top of this and every PDF. You can change it in My business.',
    'Add and send',
    'Send without a name',
  );
  if (name === null || getState().era !== era) return false;
  if (name && !getState().data.business.name.trim()) store.editBusiness({ name });
  return true;
}

/** The outcome when the PDF has left the phone; null for every other end, each of which has been said by then. */
async function sendAndSay(id: number, era: number, showLimit: () => void): Promise<Outcome | null> {
  if (getState().era !== era) return null;
  const stop = notReady(id);
  if (stop) {
    haptic.no();
    if (stop === invalidReason(id)) notify(stop);
    else notify('The PDF was not sent', stop);
    return null;
  }
  if (!(await named(era))) return null;
  const r = await sendPdf(id);
  if (r.result === 'limit') {
    haptic.no();
    showLimit();
  } else if (r.result === 'failed') {
    haptic.no();
    notify('The PDF was not sent', r.message); // raw-ok: send.ts words it
  } else if (r.result === 'sent' && r.unsaved) {
    // The PDF went, but its new status is not on the phone yet: say so plainly, and no rating prompt.
    haptic.no();
    notify('Sent, but not saved', r.message); // raw-ok: send.ts words it
  }
  return r.result === 'sent' ? r : null;
}

/** Moves on each time the screen is left or comes back, so what began in one visit never lands in another. */
export function useVisit(): RefObject<number> {
  const visit = useRef(0);
  useFocusEffect(
    useCallback(() => {
      visit.current++;
      return () => {
        visit.current++;
      };
    }, []),
  );
  return visit;
}

/** [era]: the book the screen was opened in. [onSent] runs once the PDF has left the phone, if the person is still in the
 *  [visit] they tapped Send in. Anyone who has left stays where they are: the send counts, but nothing is shown or asked. */
export function useSendPdf(id: number, era: number, visit: RefObject<number>, onSent: (r: Outcome) => void) {
  const router = useRouter();
  const [sending, setSending] = useState(false);
  // Read at the tap (rule 43bw): a second tap that lands before the button has turned grey does nothing.
  const busy = useRef(false);
  const send = () => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    const tapped = visit.current;
    const showLimit = () => router.push({ pathname: '/unlock', params: { limit: '1' } });
    void sendAndSay(id, era, showLimit)
      .then(r => {
        if (r && visit.current === tapped) onSent(r);
        else if (r && !r.unsaved) void afterSend(false);
      })
      .finally(() => {
        busy.current = false;
        setSending(false);
      });
  };
  return { send, sending };
}

// A PDF sent from its preview is shown as sent on the document, which takes this the moment it is back in front.
let handed: { id: number; era: number; r: Outcome } | null = null;

export function handOver(id: number, era: number, r: Outcome) {
  handed = { id, era, r };
}

export function takeSent(id: number, era: number): Outcome | null {
  const h = handed;
  handed = null;
  return h && h.id === id && h.era === era ? h.r : null;
}
