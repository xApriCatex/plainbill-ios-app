// One saved client. Saved as typed; a new client left blank is thrown away on leaving.
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { openedIn } from '@/lib/model';
import { sameNameAs } from '@/lib/ops';
import * as store from '@/lib/store';
import { useStore } from '@/lib/store';
import { Button } from '@/ui/Button';
import { Field } from '@/ui/Field';
import { SaveNote } from '@/ui/SaveNote';
import { useColors } from '@/ui/theme';

export default function ClientScreen() {
  const c = useColors();
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string; fresh?: string }>();
  const id = Number(params.id);
  const era = useRef(openedIn(params, store.getState().era));
  const ready = useStore(s => s.ready);
  const loadFailed = useStore(s => s.loadFailed);
  const client = useStore(s => s.era === era.current ? s.data.clients.find(x => x.id === id) : undefined);
  const docCount = useStore(s => s.data.docs.filter(d => d.clientId === id).length);
  const twin = useStore(s => sameNameAs(s.data, id)?.name);

  // Leaving tidies the name, and joins this client into one of the same name (rule 40y).
  useEffect(() => () => {
    if (store.getState().era === era.current) store.leaveClient(id);
  }, [id]);

  if (!client) {
    return (
      <View style={[styles.gone, { backgroundColor: c.bg }]}>
        <SaveNote />
        {ready && !loadFailed && <Text style={[styles.body, { color: c.muted }]}>This client is gone.</Text>}
        {ready && <Button label="Back" kind="secondary" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />}
      </View>
    );
  }

  const edit = (change: Parameters<typeof store.editClient>[1]) => {
    if (store.getState().era === era.current) store.editClient(id, change);
  };

  return (
    <ScrollView
      style={{ backgroundColor: c.bg }}
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.wrap}>
      <Field
        label="Name"
        value={client.name}
        onChange={name => edit({ name })}
        autoCapitalize="words"
        textContentType="name"
        note={
          twin
            ? `You already have a client called ${twin}. On leaving, this one joins them: their documents move over and any blank details are filled in.`
            : undefined
        }
      />
      <Field
        label="Email"
        value={client.email}
        onChange={email => edit({ email })}
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
        textContentType="emailAddress"
      />
      <Field label="Phone" value={client.phone} onChange={phone => edit({ phone })} keyboardType="phone-pad" textContentType="telephoneNumber" />
      <Field label="Address" multiline value={client.address} onChange={address => edit({ address })} textContentType="fullStreetAddress" />
      <SaveNote ok={`${docCount ? `On ${docCount} document${docCount === 1 ? '' : 's'}. ` : ''}Saved as you type.`} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 16, gap: 14 },
  gone: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  body: { fontSize: 16, lineHeight: 22 },
  small: { fontSize: 13, lineHeight: 18, textAlign: 'center' },
});
