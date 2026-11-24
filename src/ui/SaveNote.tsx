// The line under every editing screen. "Saved" is said only while saves are reaching the phone; a failed write (a
// full phone) or a data file that could not be read says so instead (APP-CHECKLIST rule 40q).
import { useEffect } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, Text, View } from 'react-native';

import * as store from '@/lib/store';
import { useStore } from '@/lib/store';

import { confirm } from './ask';
import { Button } from './Button';
import { useColors } from './theme';

export const NOT_SAVING = 'Changes are NOT being saved: the phone could not write them. Free up some space, then try again.';
export const LOCKED =
  'Changes are NOT being saved: Plainbill could not read its saved data and is leaving that file untouched. Restore a backup in My business.';

// Rule 41l: VoiceOver does not notice a warning that appears, so it is spoken once when it first shows. Screens stacked
// under the current one have their own SaveNote, so the last warning spoken is kept here and not repeated.
let spoken: string | null = null;

/** Reads the saved file again. Anything changed while the warning showed was never saved; it is dropped only on a yes. */
export async function readAgain(): Promise<void> {
  if (
    store.editedUnderWarning() &&
    !(await confirm(
      'Read the saved data again?',
      'Changes made since this warning appeared were not saved. Reading the saved data again replaces them with what is on the phone.',
      'Read again',
      true,
    ))
  ) {
    return;
  }
  await store.retryLoad();
}

export function SaveNote({ ok }: { ok: string }) {
  const c = useColors();
  const saveFailed = useStore(s => s.saveFailed);
  const loadFailed = useStore(s => s.loadFailed);
  const warning = loadFailed ? LOCKED : saveFailed ? NOT_SAVING : null;
  useEffect(() => {
    if (warning === spoken) return;
    spoken = warning;
    if (warning && Platform.OS !== 'android') AccessibilityInfo.announceForAccessibility(warning);
  }, [warning]);
  if (!saveFailed && !loadFailed) return <Text style={[styles.small, { color: c.muted }]}>{ok}</Text>;
  return (
    <View style={[styles.warn, { backgroundColor: c.banner }]}>
      <Text style={[styles.body, { color: c.text }]}>{warning}</Text>
      {/* A file that could not be read is read again (it may have been a passing error); a failed write is retried. */}
      <Button label="Try again" kind="secondary" onPress={() => void (loadFailed ? readAgain() : store.retrySave())} />
    </View>
  );
}

const styles = StyleSheet.create({
  small: { fontSize: 13, lineHeight: 18, textAlign: 'center' },
  body: { fontSize: 16, lineHeight: 22 },
  warn: { borderRadius: 12, padding: 14, gap: 10 },
});
