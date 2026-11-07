// The line under every editing screen. "Saved" is said only while saves are reaching the phone; a failed write (a
// full phone) or a data file that could not be read says so instead (APP-CHECKLIST rule 40q).
import { StyleSheet, Text, View } from 'react-native';

import * as store from '@/lib/store';
import { useStore } from '@/lib/store';

import { Button } from './Button';
import { useColors } from './theme';

export const NOT_SAVING = 'Changes are NOT being saved: the phone could not write them. Free up some space, then try again.';
export const LOCKED =
  'Changes are NOT being saved: Plainbill could not read its saved data and is leaving that file untouched. Restore a backup in My business.';

export function SaveNote({ ok }: { ok: string }) {
  const c = useColors();
  const saveFailed = useStore(s => s.saveFailed);
  const loadFailed = useStore(s => s.loadFailed);
  if (!saveFailed && !loadFailed) return <Text style={[styles.small, { color: c.muted }]}>{ok}</Text>;
  return (
    <View style={[styles.warn, { backgroundColor: c.banner }]}>
      <Text style={[styles.body, { color: c.text }]}>{loadFailed ? LOCKED : NOT_SAVING}</Text>
      {!loadFailed && <Button label="Try again" kind="secondary" onPress={() => void store.retrySave()} />}
    </View>
  );
}

const styles = StyleSheet.create({
  small: { fontSize: 13, lineHeight: 18, textAlign: 'center' },
  body: { fontSize: 16, lineHeight: 22 },
  warn: { borderRadius: 12, padding: 14, gap: 10 },
});
