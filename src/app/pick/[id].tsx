// Choose the client for one document: a saved one, a new one, or none.
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { oncePerBurst } from '@/lib/burst';
import { openedIn } from '@/lib/model';
import * as store from '@/lib/store';
import { useStore } from '@/lib/store';
import { Button } from '@/ui/Button';
import { Icon } from '@/ui/Icon';
import { SaveNote } from '@/ui/SaveNote';
import { haptic, useColors } from '@/ui/theme';
import { useBigText } from '@/ui/bigText';

export default function Pick() {
  const one = useBigText() ? undefined : 1;
  const c = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id: string }>();
  const id = Number(params.id);
  const [era] = useState(() => openedIn(params, store.getState().era));
  const exists = useStore(s => s.era === era && s.data.docs.some(d => d.id === id));
  const ready = useStore(s => s.ready);
  const loadFailed = useStore(s => s.loadFailed);
  const current = useStore(s => s.data.docs.find(d => d.id === id)?.clientId ?? null);
  const clients = useStore(s => s.data.clients);
  const people = useMemo(
    () => [...clients].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id - b.id),
    [clients],
  );

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const stillOpen = () => {
    const s = store.getState();
    return s.era === era && s.data.docs.some(d => d.id === id);
  };
  const pick = (clientId: number | null) => {
    if (!stillOpen() || (clientId !== null && !store.getState().data.clients.some(c => c.id === clientId))) return;
    store.setClient(id, clientId);
    haptic.edge();
    close();
  };

  const row = (key: string, text: string, on: boolean, onPress: () => void, sub?: string, strong?: boolean) => (
    <Pressable
      key={key}
      accessibilityRole="button"
      // Named by its words only: the tick is shown by the selected state, never read out as part of the name.
      accessibilityLabel={sub ? `${text}, ${sub}` : text}
      accessibilityState={{ selected: on }}
      aria-selected={on}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { backgroundColor: pressed ? c.photoBg : c.card, borderColor: c.line }]}>
      <View style={{ flex: 1 }}>
        <Text style={[styles.main, { color: strong ? c.primary : c.text, fontWeight: strong ? '600' : '500' }]} numberOfLines={one}>
          {text}
        </Text>
        {!!sub && (
          <Text style={[styles.sub, { color: c.muted }]} numberOfLines={one}>
            {sub}
          </Text>
        )}
      </View>
      {on && <Icon name="checkmark" size={18} color={c.primary} />}
    </Pressable>
  );

  // a link to a document that no longer exists (or never did) gets a plain dead end, not a picker that does nothing
  if (!exists) {
    return (
      <View style={[styles.gone, { backgroundColor: c.bg }]}>
        <SaveNote />
        {ready && !loadFailed && <Text style={[styles.sub, { color: c.muted }]}>This document is gone.</Text>}
        {ready && <Button label="Back to the list" kind="secondary" onPress={close} />}
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <FlatList
        contentInsetAdjustmentBehavior="automatic"
        data={people}
        keyExtractor={p => String(p.id)}
        contentContainerStyle={{ paddingTop: 12, paddingBottom: 24 + insets.bottom }}
        ListHeaderComponent={
          <>
            <SaveNote />
            {row(
              'new',
              '+ New client',
              false,
              () =>
                oncePerBurst('new:CLIENTS', () => {
                  if (!stillOpen()) return;
                  const cid = store.createClient();
                  store.setClient(id, cid);
                  router.replace({ pathname: '/client/[id]', params: { id: String(cid), era: String(era), fresh: '1' } });
                }),
              undefined,
              true,
            )}
            {row('none', 'No client', current == null, () => pick(null))}
          </>
        }
        renderItem={({ item: p }) =>
          row(String(p.id), p.name.trim() || '(no name)', current === p.id, () => pick(p.id), [p.email, p.phone].filter(s => s.trim()).join('  ·  '))
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  gone: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    minHeight: 52,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  main: { fontSize: 17, lineHeight: 22 },
  sub: { fontSize: 14, lineHeight: 19, marginTop: 2 },
});
