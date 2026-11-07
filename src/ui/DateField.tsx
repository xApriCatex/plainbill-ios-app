// Browser preview only: the browser's own date box.
import { createElement } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { isoDay, MAX_DAY, MIN_DAY } from '@/lib/model';

import { useColors } from './theme';

export function DateField({
  label,
  day,
  onDay,
  min = MIN_DAY,
  style,
}: {
  label: string;
  day: number;
  onDay: (day: number) => void;
  /** The earliest day the record can have (a due date never comes before the document's own date). */
  min?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const c = useColors();
  return (
    <View style={[styles.wrap, style]}>
      <Text style={[styles.label, { color: c.muted }]}>{label}</Text>
      {createElement('input', {
        type: 'date',
        'aria-label': label,
        value: isoDay(day),
        min: isoDay(min),
        max: isoDay(MAX_DAY),
        onChange: (e: { target: { value: string } }) => {
          const t = Date.parse(`${e.target.value}T00:00:00Z`);
          // A typed date outside the range is refused; the box goes back to the date it had.
          const d = Math.round(t / 86_400_000);
          if (!Number.isNaN(t) && d >= min && d <= MAX_DAY) onDay(d);
        },
        style: {
          fontSize: 17,
          padding: '8px 10px',
          borderRadius: 10,
          border: `1px solid ${c.line}`,
          background: c.card,
          color: c.text,
          fontFamily: 'inherit',
        },
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'flex-start' },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '500', marginBottom: 4 },
});
