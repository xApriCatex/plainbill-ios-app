// Labelled text fields. Number fields keep what the person types and only pass on a value that reads as a number;
// anything else is marked in red and kept, so a half-typed "12," never jumps back.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, TextInput, View, type KeyboardTypeOptions, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';

import { useColors } from './theme';

type Base = {
  label: string;
  style?: StyleProp<ViewStyle>;
  multiline?: boolean;
  placeholder?: string;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: TextInputProps['autoCapitalize'];
  autoComplete?: TextInputProps['autoComplete'];
  textContentType?: TextInputProps['textContentType'];
  note?: string | null;
  error?: string | null;
  onFocus?: () => void;
  onBlur?: () => void;
  children?: ReactNode;
  testID?: string;
};

export function Field({ value, onChange, ...p }: Base & { value: string; onChange: (s: string) => void }) {
  return <Box placeholder="Optional" {...p} value={value} onChange={onChange} />;
}

function Box({
  label,
  style,
  multiline,
  note,
  error,
  value,
  onChange,
  children,
  ...input
}: Base & { value: string; onChange: (s: string) => void }) {
  const c = useColors();
  return (
    <View style={style}>
      <Text style={[styles.label, { color: error ? c.toss : c.muted }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        multiline={multiline}
        placeholderTextColor={c.muted}
        style={[
          styles.input,
          multiline && styles.multi,
          { color: c.text, backgroundColor: c.card, borderColor: error ? c.toss : c.line },
        ]}
        {...input}
      />
      {error ? (
        <Text style={[styles.note, { color: c.toss }]}>{error}</Text>
      ) : note ? (
        <Text style={[styles.note, { color: c.muted }]}>{note}</Text>
      ) : null}
      {children}
    </View>
  );
}

/**
 * [value] is the stored number; [show] turns it into what the field shows; [parse] reads typing back (null = not a
 * number). [onBad] tells the screen while the field holds something unreadable. [always]: hand on every readable
 * value, even one equal to [value] (typing a number again confirms it, as on a line a damaged file left to check).
 */
export function NumberField({
  value,
  show,
  parse,
  onValue,
  onBad,
  bad = 'Not a number',
  always = false,
  reset,
  ...p
}: Base & {
  value: number;
  show: (n: number) => string;
  parse: (s: string) => number | null;
  onValue: (n: number) => void;
  onBad?: (bad: boolean) => void;
  bad?: string;
  always?: boolean;
  /** Goes up when the value is set from elsewhere even if it is the same number (a suggestion picked). */
  reset?: number;
}) {
  const [text, setText] = useState(() => (value ? show(value) : ''));
  const [wrong, setWrong] = useState(false);
  const typing = useRef(false);
  // The last number this field handed on itself: a change to anything else came from elsewhere.
  const mine = useRef<number | null>(null);

  const fns = useRef({ show, parse, onBad });
  useEffect(() => {
    fns.current = { show, parse, onBad };
  });

  // A change from elsewhere (an autocomplete pick, a restore) replaces the text unless it already reads as it, even
  // mid-typing. The field then shows the stored number, which always reads, so an earlier "Not an amount" and the
  // screen's send block go with it (H9).
  const seenReset = useRef(reset);
  useEffect(() => {
    const forced = seenReset.current !== reset;
    seenReset.current = reset;
    if (!forced && typing.current && value === mine.current) return;
    const f = fns.current;
    setText(t => (f.parse(t) === value || (!t.trim() && !value) ? t : value ? f.show(value) : ''));
    setWrong(w => {
      if (w) f.onBad?.(false);
      return false;
    });
  }, [value, reset]);

  // A field that goes away (a removed line) no longer holds anything wrong.
  useEffect(() => () => fns.current.onBad?.(false), []);

  return (
    <Box
      placeholder={always ? 'Enter a value' : '0 if blank'}
      {...p}
      keyboardType={p.keyboardType ?? 'decimal-pad'}
      value={text}
      error={wrong ? bad : null}
      onFocus={() => {
        typing.current = true;
        p.onFocus?.();
      }}
      onBlur={() => {
        typing.current = false;
        const n = parse(text);
        if (n != null) setText(n ? show(n) : '');
        p.onBlur?.();
      }}
      onChange={t => {
        setText(t);
        const n = t.trim() ? parse(t) : 0;
        const isBad = n == null;
        setWrong(isBad);
        onBad?.(isBad);
        // [always]: a number typed into a marked box settles it, even the one already stored. An emptied box does not:
        // a blank is no one's price.
        if (n != null && (n !== value || (always && t.trim()))) {
          mine.current = n;
          onValue(n);
        }
      }}
    />
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 13, lineHeight: 18, fontWeight: '500', marginBottom: 4 },
  input: {
    fontSize: 17,
    lineHeight: 22,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  multi: { minHeight: 88, textAlignVertical: 'top', paddingTop: 10 },
  note: { fontSize: 13, lineHeight: 18, marginTop: 4 },
});
