import { ActivityIndicator, Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';

import { useColors } from './theme';

type Props = {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'plain';
  busy?: boolean;
  disabled?: boolean;
  hint?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
};

export function Button({ label, onPress, kind = 'primary', busy, disabled, hint, testID, style }: Props) {
  const c = useColors();
  const bg = kind === 'primary' ? c.primary : kind === 'secondary' ? c.card : 'transparent';
  const fg = kind === 'primary' ? c.onPrimary : c.text;
  const off = disabled || busy;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      aria-disabled={!!off}
      aria-busy={!!busy}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        { backgroundColor: bg, opacity: off ? 0.5 : pressed ? 0.75 : 1 },
        kind === 'secondary' && { borderWidth: StyleSheet.hairlineWidth, borderColor: c.line },
        style,
      ]}>
      {busy ? (
        <ActivityIndicator color={fg} />
      ) : (
        <Text style={[styles.label, { color: fg, textDecorationLine: kind === 'plain' ? 'underline' : 'none' }]}>{label}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { minHeight: 52, borderRadius: 14, paddingHorizontal: 20, paddingVertical: 12, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 17, fontWeight: '600', textAlign: 'center' },
});
