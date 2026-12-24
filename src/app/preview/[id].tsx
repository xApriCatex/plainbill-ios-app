// The PDF as the client will get it, before anything is sent. Looking is free: nothing is counted, nothing changes.
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useCallback, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { docLink, openedIn, type Data } from '@/lib/model';
import { previewPdf } from '@/lib/send';
import { getState, useStore } from '@/lib/store';
import { Button } from '@/ui/Button';
import { Page } from '@/ui/Page';
import { SaveNote } from '@/ui/SaveNote';
import { useColors } from '@/ui/theme';
import { handOver, useSendPdf } from '@/ui/useSendPdf';

export default function Preview() {
  const c = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const header = useHeaderHeight();
  const params = useLocalSearchParams<{ id: string }>();
  const id = Number(params.id);
  // The book this screen was opened in: after a restore its document counts as gone (rule 43cj).
  const [era] = useState(() => openedIn(params, getState().era));
  const doc = useStore(s => (s.era === era ? s.data.docs.find(d => d.id === id) : undefined));
  const ready = useStore(s => s.ready);
  const named = useStore(s => !!s.data.business.name.trim());
  const [page, setPage] = useState<{ uri?: string; message?: string }>({});

  // Made when the screen comes to the front, and again only when something changed since (My business, from here).
  const shown = useRef<Data | null>(null);
  const turn = useRef(0);
  const make = useCallback(async () => {
    const mine = ++turn.current;
    shown.current = getState().data;
    setPage({});
    const made = await previewPdf(id, era);
    if (mine !== turn.current) return;
    setPage(made);
    if ('message' in made) AccessibilityInfo.announceForAccessibility(made.message);
  }, [id, era]);
  useFocusEffect(
    useCallback(() => {
      if (ready && shown.current !== getState().data) void make();
    }, [ready, make]),
  );

  const back = () => {
    if (router.canGoBack()) router.back();
    else router.replace(doc ? { pathname: '/doc/[id]', params: docLink(id, era) } : '/');
  };
  const { send, sending } = useSendPdf(id, era, r => {
    handOver(id, era, r);
    back();
  });

  const under = { flex: 1, paddingTop: header, backgroundColor: c.bg };
  if (!doc) {
    return (
      <View style={under}>
        <View style={styles.middle}>
          <SaveNote />
          {ready && <Text style={[styles.body, { color: c.muted }]}>This document is gone.</Text>}
          {ready && <Button label="Go back" kind="secondary" onPress={back} />}
        </View>
      </View>
    );
  }
  return (
    <View style={under}>
      <View style={styles.head}>
        <Text style={[styles.body, { color: c.text }]}>
          {doc.status === 'DRAFT' ? 'This is what your client gets. Nothing is sent yet.' : 'This is what your client gets.'}
        </Text>
        {!named && (
          <Button label="Your name is missing from it. Add it" kind="plain" onPress={() => router.push('/business')} style={styles.name} />
        )}
        <SaveNote />
      </View>
      <View style={[styles.page, { borderColor: c.line, backgroundColor: c.photoBg }]}>
        {page.uri ? (
          <Page uri={page.uri} />
        ) : (
          <View style={styles.middle}>
            {page.message ? (
              <>
                <Text style={[styles.body, styles.centred, { color: c.text }]}>{page.message}</Text>
                <Button label="Make it again" kind="secondary" onPress={() => void make()} />
              </>
            ) : (
              <ActivityIndicator color={c.muted} accessibilityLabel="Making the PDF" />
            )}
          </View>
        )}
      </View>
      <View style={[styles.bar, { paddingBottom: 12 + insets.bottom }]}>
        <Button label="Send PDF" busy={sending} onPress={send} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: 16, paddingVertical: 8, gap: 6 },
  body: { fontSize: 16, lineHeight: 22 },
  centred: { textAlign: 'center' },
  name: { minHeight: 44, paddingHorizontal: 0, paddingVertical: 6, alignItems: 'flex-start' },
  page: { flex: 1, borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  bar: { paddingHorizontal: 16, paddingTop: 10 },
});
