// The PDF as the client will get it, before anything is sent. Looking is free: nothing is counted, nothing changes.
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { docLink, openedIn, type Data } from '@/lib/model';
import { previewPdf } from '@/lib/send';
import { getState, useStore } from '@/lib/store';
import { Button } from '@/ui/Button';
import { Page } from '@/ui/Page';
import { SaveNote } from '@/ui/SaveNote';
import { useColors } from '@/ui/theme';
import { handOver, useSendPdf, useVisit } from '@/ui/useSendPdf';

const NOT_DRAWN = 'The phone could not show the PDF.';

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
  const data = useStore(s => s.data);
  const named = !!data.business.name.trim();
  const [page, setPage] = useState<{ uri?: string; message?: string }>({});

  const say = useCallback((message: string) => {
    setPage({ message });
    AccessibilityInfo.announceForAccessibility(message);
  }, []);
  const shown = useRef<Data | null>(null);
  const turn = useRef(0);
  const make = useCallback(async () => {
    const mine = ++turn.current;
    shown.current = getState().data;
    setPage({});
    const made = await previewPdf(id, era);
    if (mine !== turn.current) return;
    if ('message' in made) say(made.message);
    else setPage(made);
  }, [id, era, say]);

  const back = () => {
    if (router.canGoBack()) router.back();
    else router.replace(doc ? { pathname: '/doc/[id]', params: docLink(id, era) } : '/');
  };
  const visit = useVisit();
  const done = useRef(false); // sent, and on the way back to the document
  const { send, sending } = useSendPdf(id, era, visit, r => {
    done.current = true;
    handOver(id, era, r);
    back();
  });

  // Made when the screen comes to the front, and again once something has changed since: in My business, or by the name
  // asked for at Send when nothing was sent after all. Not while a send is on, which makes its own.
  const [front, setFront] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFront(true);
      return () => setFront(false);
    }, []),
  );
  useEffect(() => {
    if (ready && front && !sending && !done.current && shown.current !== data) void make();
  }, [ready, front, sending, data, make]);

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
      {/* At the largest text sizes these words scroll (a warning first), so the page and Send PDF stay on the screen. */}
      <ScrollView alwaysBounceVertical={false} style={styles.words} contentContainerStyle={styles.head}>
        <SaveNote />
        <Text style={[styles.body, { color: c.text }]}>
          {doc.status === 'DRAFT' ? 'This is what your client gets. Nothing is sent yet.' : 'This is what your client gets.'}
        </Text>
        {!named && (
          <Button label="Your name is missing from it. Add it" kind="plain" onPress={() => router.push('/business')} style={styles.name} />
        )}
      </ScrollView>
      <View style={[styles.page, { borderColor: c.line, backgroundColor: c.photoBg }]}>
        {page.uri ? (
          <Page uri={page.uri} onFailed={() => say(NOT_DRAWN)} />
        ) : page.message ? (
          <ScrollView alwaysBounceVertical={false} contentContainerStyle={styles.said}>
            <Text style={[styles.body, styles.centred, { color: c.text }]}>{page.message}</Text>
            <Button label="Make it again" kind="secondary" onPress={() => void make()} />
          </ScrollView>
        ) : (
          <View style={styles.middle}>
            <ActivityIndicator color={c.muted} accessibilityLabel="Making the PDF" />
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
  words: { flexGrow: 0, flexShrink: 1 },
  head: { paddingHorizontal: 16, paddingVertical: 8, gap: 6 },
  body: { fontSize: 16, lineHeight: 22 },
  centred: { textAlign: 'center' },
  name: { minHeight: 44, paddingHorizontal: 0, paddingVertical: 6, alignItems: 'flex-start' },
  page: { flex: 1, minHeight: '45%', borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  said: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  bar: { paddingHorizontal: 16, paddingTop: 10 },
});
