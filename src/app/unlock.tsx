// The Unlimited sheet: what it adds, the price from the App Store, buy and restore. Opened with limit=1 when the
// month's free invoices are used up, it says so and when they start again.
// no-header-inset: a modal sheet with no header.
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { showDay, dayOf } from '@/lib/model';
import { FREE_PER_MONTH, paywallTitle, refillDate } from '@/lib/sends';
import { useStore } from '@/lib/store';
import { Est } from '@/lib/words';
import { buy, clearError, loadPrice, PRIVACY, restore, type RestoreResult, useUnlock } from '@/lib/unlock';
import { Button } from '@/ui/Button';
import { Icon } from '@/ui/Icon';
import { SaveNote } from '@/ui/SaveNote';
import { haptic, useColors } from '@/ui/theme';

export default function Unlock() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { unlimited, status, price, product, busy, error } = useUnlock();
  const [restored, setRestored] = useState<RestoreResult | null>(null);
  const limit = useLocalSearchParams<{ limit?: string }>().limit === '1';
  useStore(s => s.month); // re-render when the month turns
  const sent = useStore(s => s.sent);
  const allowanceUnread = useStore(s => s.allowanceUnread);
  const { title, usedUp } = paywallTitle(limit && !allowanceUnread, unlimited, sent, new Date());

  useEffect(() => {
    void loadPrice();
    return () => clearError();
  }, []);

  useEffect(() => {
    if (unlimited) haptic.done();
  }, [unlimited]);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const refill = showDay(dayOf(refillDate(new Date())));

  const lines: [string, string][] = [
    ['Send as many invoices as you like', `No monthly limit of ${FREE_PER_MONTH}.`],
    ['Pay once, keep it', 'No subscription. Restore it on any iPhone signed in to the same Apple Account.'],
    ['Everything else stays free', `${Est}s, backups, the spreadsheet export and everything you have made, either way.`],
  ];

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Pressable
        onPress={close}
        accessibilityRole="button"
        accessibilityLabel="Close"
        hitSlop={12}
        style={[styles.close, { backgroundColor: c.card }]}>
        <Icon name="xmark" size={16} color={c.text} />
      </Pressable>
      <ScrollView contentContainerStyle={[styles.wrap, { paddingBottom: insets.bottom + 24 }]}>
        <Text style={[styles.title, { color: c.text }]} accessibilityRole="header">
          {title}
        </Text>
        <SaveNote />
        {usedUp && (
          <Text style={[styles.lead, { color: c.text }]}>
            Free invoice sends start again on {refill}.
          </Text>
        )}
        {!unlimited && (
          <Text style={[styles.lead, { color: c.text }]}>
            Unlimited removes the monthly limit for good: {price ? `one payment of ${price}` : 'one payment'}, no subscription.
          </Text>
        )}
        {unlimited ? (
          <>
            <Text style={[styles.body, { color: c.muted, marginTop: 8 }]}>Thank you for supporting Plainbill. Send as many invoices as you like.</Text>
            <Button label="Done" onPress={close} style={{ marginTop: 32 }} />
          </>
        ) : (
          <>
            <View style={styles.lines}>
              {lines.map(([head, body]) => (
                <View key={head} style={styles.line}>
                  <Icon name="checkmark" size={18} color={c.keep} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[styles.head, { color: c.text }]}>{head}</Text>
                    <Text style={[styles.body, { color: c.muted }]}>{body}</Text>
                  </View>
                </View>
              ))}
            </View>
            {price ? (
              <Button label={`Get Unlimited · ${price}`} busy={busy} disabled={status === 'waiting'} onPress={buy} />
            ) : product === 'failed' ? (
              <Button label="Try price again" kind="secondary" onPress={loadPrice} hint="Asks the App Store for the price again" />
            ) : (
              <Button label="Getting the price…" busy onPress={() => {}} />
            )}
            {!price && product === 'failed' && (
              <Text style={[styles.error, { color: c.muted }]}>Couldn’t reach the App Store. Check your connection.</Text>
            )}
            {error && <Text style={[styles.error, { color: c.toss }]}>{error}</Text>}
            {restored && restored !== 'restored' && !error && (
              <Text style={[styles.error, { color: restored === 'failed' ? c.toss : c.muted }]}>
                {restored === 'none'
                  ? 'No earlier purchase found for this Apple Account.'
                  : 'Couldn’t check with the App Store. Check your connection and try again.'}
              </Text>
            )}
            {limit && <Button label="Not now" kind="secondary" onPress={close} style={{ marginTop: 10 }} />}
            <Button
              label="Restore purchase"
              kind="plain"
              disabled={busy}
              onPress={async () => {
                setRestored(null);
                setRestored(await restore());
              }}
              style={{ marginTop: 6 }}
            />
            <Text style={[styles.small, { color: c.muted }]}>
              One-time purchase, charged to your Apple Account.{' '}
              <Text
                style={{ textDecorationLine: 'underline' }}
                accessibilityRole="link"
                onPress={() => WebBrowser.openBrowserAsync(PRIVACY)}>
                Privacy policy
              </Text>
            </Text>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  close: { position: 'absolute', top: 16, right: 16, zIndex: 2, width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  wrap: { padding: 24, paddingTop: 64 },
  title: { fontSize: 30, fontWeight: '700', lineHeight: 36, paddingRight: 32 },
  lead: { fontSize: 17, lineHeight: 23, marginTop: 10 },
  lines: { gap: 20, marginTop: 28, marginBottom: 28 },
  line: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  head: { fontSize: 18, lineHeight: 24, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 22 },
  error: { fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 12 },
  small: { fontSize: 13, lineHeight: 18, textAlign: 'center', marginTop: 16 },
});
