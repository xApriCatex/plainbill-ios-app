// The small drawing on an empty list: a blank invoice, an estimate beside it, or a contact card. Plain shapes in the
// app's own colours, so it follows light and dark. Decoration only: VoiceOver skips it.
import { StyleSheet, View } from 'react-native';

import { useColors } from './theme';

export function EmptyArt({ kind }: { kind: 'INV' | 'EST' | 'CLIENTS' }) {
  const c = useColors();
  const line = (width: number, strong = false) => (
    <View style={{ width, height: 6, borderRadius: 3, backgroundColor: strong ? c.primary : c.line }} />
  );
  const sheet = { backgroundColor: c.card, borderColor: c.line };
  if (kind === 'CLIENTS')
    return (
      <View style={styles.stage} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={[styles.contact, styles.contactBack, sheet]} />
        <View style={[styles.contact, sheet]}>
          <View style={[styles.person, { backgroundColor: c.sentBg }]}>
            <View style={[styles.headDot, { backgroundColor: c.primary }]} />
            <View style={[styles.shoulders, { backgroundColor: c.primary }]} />
          </View>
          <View style={{ gap: 9 }}>
            {line(72, true)}
            {line(54)}
            {line(62)}
          </View>
        </View>
      </View>
    );
  return (
    <View style={styles.stage} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[styles.sheet, styles.sheetBack, sheet]} />
      <View style={[styles.sheet, styles.sheetFront, sheet]}>
        <View style={styles.top}>
          <View style={[styles.logo, { backgroundColor: c.primary }]} />
          {line(30)}
        </View>
        {[46, 58, 38].map((w, i) => (
          <View key={i} style={styles.item}>
            {line(w)}
            {line(14)}
          </View>
        ))}
        <View style={[styles.rule, { backgroundColor: c.line }]} />
        <View style={[styles.item, { justifyContent: 'flex-end' }]}>
          <View style={[styles.total, { backgroundColor: kind === 'INV' ? c.paidBg : c.sentBg }]}>
            <View style={{ width: 26, height: 6, borderRadius: 3, backgroundColor: kind === 'INV' ? c.paidInk : c.sentInk }} />
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { height: 164, alignItems: 'center', justifyContent: 'center' },
  sheet: { position: 'absolute', width: 112, height: 146, borderRadius: 8, borderWidth: 1 },
  sheetBack: { transform: [{ translateX: -20 }, { rotate: '-9deg' }] },
  sheetFront: { padding: 12, gap: 9, transform: [{ translateX: 8 }, { rotate: '3deg' }] },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  logo: { width: 20, height: 20, borderRadius: 5 },
  item: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rule: { height: 1, marginTop: 2 },
  total: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 6 },
  contact: { position: 'absolute', width: 176, height: 104, borderRadius: 12, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16 },
  contactBack: { transform: [{ translateY: -14 }, { rotate: '-5deg' }] },
  person: { width: 52, height: 52, borderRadius: 26, overflow: 'hidden', alignItems: 'center' },
  headDot: { width: 18, height: 18, borderRadius: 9, marginTop: 10 },
  shoulders: { width: 34, height: 24, borderRadius: 14, marginTop: 4 },
});
