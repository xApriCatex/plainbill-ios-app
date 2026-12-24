// What to do next, at the top of a document that has been sent: mark the invoice paid, or turn the estimate into one.
import { useRouter } from 'expo-router';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';

import { showDay, type Doc } from '@/lib/model';
import { useStore } from '@/lib/store';
import { est } from '@/lib/words';

import { Button } from './Button';
import { mark, turnIntoInvoice } from './docActions';
import { useColors } from './theme';

/** "Sent: $80.00 for Mrs Patel", said the moment it has gone; the amount alone without a client. */
export const sentWords = (total: string, who: string) => `Sent: ${total}${who.trim() ? ` for ${who.trim()}` : ''}`;

/** [justSent]: sentWords as it was when the PDF went, so a later edit never changes what the card says was sent; '' otherwise. */
type Props = { doc: Doc; era: number; late: boolean; justSent: string };

export function SentCard({ doc, era, late, justSent }: Props) {
  const c = useColors();
  const router = useRouter();
  const made = useStore(s => s.data.docs.some(d => d.fromEstimateId === doc.id));
  const unread = useStore(s => s.loadFailed); // nothing can be marked while the saved book could not be read
  if (doc.status !== 'SENT' || unread) return null;
  const inv = doc.kind === 'INV';
  if (!inv && made && !justSent) return null;
  const due = doc.dueDay == null ? '' : `${late ? 'It was due' : 'Due'} ${showDay(doc.dueDay)}.`;
  const next = inv
    ? [due, justSent ? 'When the money comes in, tap Mark paid.' : ''].filter(Boolean).join(' ')
    : made
      ? ''
      : `When they say yes to this ${est}, turn it into an invoice.`;
  return (
    <View style={[styles.card, { backgroundColor: c.sentBg }]}>
      {(!!justSent || inv) && <Text style={[styles.main, { color: c.text }]}>{justSent || 'Not marked paid yet'}</Text>}
      {!!next && <Text style={[styles.body, { color: c.text }]}>{next}</Text>}
      {inv && (
        <Button
          label="Mark paid"
          kind="secondary"
          testID="mark-paid"
          onPress={() => {
            if (mark(doc, era, 'PAID')) AccessibilityInfo.announceForAccessibility(`${doc.number} is marked paid.`);
          }}
        />
      )}
      {!inv && !made && (
        <Button label="Turn into invoice" kind="secondary" testID="to-invoice" onPress={() => turnIntoInvoice(doc, era, router)} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 12, padding: 14, gap: 10 },
  main: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 22 },
});
