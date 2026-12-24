// The Send PDF button, on the document and on its preview: what is checked first, and what is said for each way it ends.
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';

import { invalidReason } from '@/lib/invalid';
import { notReady, sendPdf, type Outcome } from '@/lib/send';
import * as store from '@/lib/store';
import { getState } from '@/lib/store';

import { askText, notify } from './ask';
import { haptic } from './theme';

/**
 * Asked before the very first document goes out, while there is no name to put on it: a client cannot tell who a nameless
 * invoice is from. False when the person backs out. Anyone who has sent one before has chosen, and is not asked.
 */
async function named(era: number): Promise<boolean> {
  const { data, loadFailed } = getState();
  if (loadFailed || data.business.name.trim() || data.docs.some(d => d.status !== 'DRAFT')) return true;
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

/** [era]: the book the screen was opened in. [onSent] runs once the PDF has left the phone. */
export function useSendPdf(id: number, era: number, onSent: (r: Outcome) => void) {
  const router = useRouter();
  const [sending, setSending] = useState(false);
  // Read at the tap (rule 43bw): a second tap that lands before the button has turned grey does nothing.
  const busy = useRef(false);
  const send = () => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    const showLimit = () => router.push({ pathname: '/unlock', params: { limit: '1' } });
    void sendAndSay(id, era, showLimit)
      .finally(() => {
        busy.current = false;
        setSending(false);
      })
      .then(r => {
        if (r) onSent(r);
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
