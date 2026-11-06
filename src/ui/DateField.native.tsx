// A date with the phone's own compact date button (tap it for a calendar).
import DateTimePicker from '@react-native-community/datetimepicker';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { dateOfDay, dayOf, MAX_DAY, MIN_DAY } from '@/lib/model';

import { useColors } from './theme';

export function DateField({
  label,
  day,
  onDay,
  style,
}: {
  label: string;
  day: number;
  onDay: (day: number) => void;
  style?: StyleProp<ViewStyle>;
}) {
  const c = useColors();
  return (
    <View style={[styles.wrap, style]}>
      <Text style={[styles.label, { color: c.muted }]}>{label}</Text>
      <DateTimePicker
        accessibilityLabel={label}
        value={dateOfDay(day)}
        mode="date"
        display="compact"
        minimumDate={dateOfDay(MIN_DAY)}
        maximumDate={dateOfDay(MAX_DAY)}
        accentColor={c.primary}
        onChange={(e, d) => {
          if (e.type === 'set' && d) onDay(dayOf(d));
        }}
        style={styles.picker}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'flex-start' },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '500', marginBottom: 4 },
  picker: { marginLeft: -8 },
});
