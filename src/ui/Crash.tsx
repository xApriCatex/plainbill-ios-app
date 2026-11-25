// The root error screen (rule 43dc). A screen that fails to draw says only that: whether the last change was saved
// is not known here, so it promises nothing about it. Try again draws the screen afresh.
import type { ErrorBoundaryProps } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { Button } from './Button';
import { useColors } from './theme';

export function Crash({ retry }: ErrorBoundaryProps) {
  const c = useColors();
  return (
    <View style={[styles.box, { backgroundColor: c.bg }]}>
      <Text accessibilityRole="header" style={[styles.title, { color: c.text }]}>
        Plainbill could not show this screen.
      </Text>
      <Text style={[styles.body, { color: c.muted }]}>Try again. If it keeps happening, contact apricate00@gmail.com.</Text>
      <Button label="Try again" onPress={() => void retry()} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flex: 1, justifyContent: 'center', padding: 32, gap: 16 },
  title: { fontSize: 20, lineHeight: 26, fontWeight: '600', textAlign: 'center' },
  body: { fontSize: 16, lineHeight: 22, textAlign: 'center' },
});
