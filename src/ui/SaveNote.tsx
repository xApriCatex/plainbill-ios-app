// The line under every editing screen. "Saved" is said only while saves are reaching the phone; a failed write (a
// full phone) or a data file that could not be read says so instead (APP-CHECKLIST rule 40q).
import { useEffect } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, Text, View } from 'react-native';

import * as store from '@/lib/store';
import { useStore } from '@/lib/store';

import { Button } from './Button';
import { useColors } from './theme';

export const NOT_SAVING = 'Changes are NOT being saved: the phone could not write them. Free up some space, then try again.';
export const LOCKED =
  'Changes are NOT being saved: Plainbill could not read its saved data and is leaving that file untouched. Restore a backup in My business.';
export const WAITING = 'Changes are waiting to be saved. If this takes a while, try again.';
export const ALLOWANCE_UNREAD = 'Plainbill could not read the free invoice count. Free invoice sends are paused. Unlock the phone and try again.';
export const CLEANUP_FAILED = 'Your changes are saved, but Plainbill could not remove the old logo file. Try again.';

// Rule 41l: VoiceOver does not notice a warning that appears, so it is spoken once when it first shows. Screens stacked
// under the current one have their own SaveNote, so the last warning spoken is kept here and not repeated.
let spoken: string | null = null;

export function SaveNote({ ok }: { ok?: string }) {
  const c = useColors();
  const saveFailed = useStore(s => s.saveFailed);
  const loadFailed = useStore(s => s.loadFailed);
  const waiting = useStore(s => s.saveWaiting);
  const unread = useStore(s => s.allowanceUnread);
  const cleanupFailed = useStore(s => s.cleanupFailed);
  const warning = saveFailed ? NOT_SAVING : loadFailed ? LOCKED : waiting ? WAITING : cleanupFailed ? CLEANUP_FAILED : unread ? ALLOWANCE_UNREAD : null;
  useEffect(() => {
    if (warning === spoken) return;
    spoken = warning;
    if (warning && Platform.OS !== 'android') AccessibilityInfo.announceForAccessibility(warning);
  }, [warning]);
  if (!warning) return ok ? <Text style={[styles.small, { color: c.muted }]}>{ok}</Text> : null;
  return (
    <View style={[styles.warn, { backgroundColor: c.banner }]}>
      <Text style={[styles.body, { color: c.text }]}>{warning}</Text>
      <Button label="Try again" kind="secondary" onPress={() => void store.retrySave()} />
    </View>
  );
}

const styles = StyleSheet.create({
  small: { fontSize: 13, lineHeight: 18, textAlign: 'center' },
  body: { fontSize: 16, lineHeight: 22 },
  warn: { borderRadius: 12, padding: 14, gap: 10 },
});
