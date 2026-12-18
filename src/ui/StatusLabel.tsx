// Where an invoice or estimate stands, as a small coloured label. The word always says it too, never colour alone.
import { StyleSheet, Text, View } from 'react-native';

import { statusWord, type Doc } from '@/lib/model';

import { useColors } from './theme';

export function StatusLabel({ doc, late }: { doc: Doc; late: boolean }) {
  const c = useColors();
  const [bg, ink] = late
    ? [c.lateBg, c.lateInk]
    : doc.status === 'PAID'
      ? [c.paidBg, c.paidInk]
      : doc.status === 'SENT'
        ? [c.sentBg, c.sentInk]
        : [c.draftBg, c.draftInk];
  return (
    <View style={[styles.pill, { backgroundColor: bg }]}>
      <Text style={[styles.word, { color: ink }]}>{late ? 'Overdue' : statusWord(doc)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { alignSelf: 'flex-start', borderRadius: 7, paddingHorizontal: 8, paddingVertical: 2 },
  word: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
});
