// Header buttons. They live in the layout and subscribe to the store themselves, so screens never push header
// options on every render (which loops the navigator). They navigate with router.push, not <Link asChild>, which
// rejects array styles on web.
import { useRouter } from 'expo-router';
import { Platform, Pressable, StyleSheet, Text } from 'react-native';

import { invalidReason } from '@/lib/invalid';
import { docLink, type Status } from '@/lib/model';
import * as ops from '@/lib/ops';
import * as store from '@/lib/store';
import { useStore } from '@/lib/store';

import { choose, confirm, notify } from './ask';
import { Icon } from './Icon';
import { haptic, useColors } from './theme';

/** Home: My business (name, logo, backups, Unlimited). */
export function HomeButtons() {
  const c = useColors();
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="My business"
      hitSlop={10}
      style={styles.text}
      onPress={() => router.push('/business')}>
      <Text style={[styles.label, { color: c.text }]}>My business</Text>
    </Pressable>
  );
}

const WORD: Record<Status, string> = { DRAFT: 'draft', SENT: 'sent', PAID: 'paid', CONVERTED: 'turned into invoice' };

/** The document's "more" menu: change its status, turn an estimate into an invoice, duplicate, delete. */
export function DocMenu({ id }: { id: number }) {
  const c = useColors();
  const router = useRouter();
  const era = useStore(s => s.era);
  const doc = useStore(s => s.data.docs.find(d => d.id === id));
  // An estimate already turned into an invoice offers that invoice, never a second copy (even if marked draft again).
  const made = useStore(s => s.data.docs.find(d => d.kind === 'INV' && d.fromEstimateId === id));
  if (!doc) return null;
  const est = doc.kind === 'EST';
  const current = () => {
    const s = store.getState();
    return s.era === era && !s.loadFailed
      ? s.data.docs.find(d => d.id === id && d.kind === doc.kind && d.number === doc.number)
      : undefined;
  };

  const open = async () => {
    if (!current()) return;
    const statuses: Status[] = (est ? (['DRAFT', 'SENT'] as const) : (['DRAFT', 'SENT', 'PAID'] as const)).filter(s => s !== doc.status);
    const options = [
      ...statuses.map(s => `Mark ${WORD[s]}`),
      ...(est ? [made ? `Open ${made.number}` : 'Turn into invoice'] : []),
      'Duplicate',
      'Delete',
    ];
    const i = await choose(options, options.length - 1);
    if (i < 0 || !current()) return;
    const pick = options[i];
    // Marking it sent or paid, turning it into an invoice and copying it all use the saved values: a field still
    // shown in red stops them, with the reason (rule 43df). Mark draft, Open and Delete do not.
    const usesValues = (i < statuses.length && statuses[i] !== 'DRAFT') || pick === 'Turn into invoice' || pick === 'Duplicate';
    const red = usesValues ? invalidReason(id) : null;
    if (red) {
      haptic.no();
      notify(red);
      return;
    }
    if (i < statuses.length) {
      store.setStatus(id, statuses[i]);
      haptic.decide();
    } else if (pick === 'Turn into invoice') {
      const next = store.convertToInvoice(id);
      if (next != null) router.replace({ pathname: '/doc/[id]', params: docLink(next, store.getState().era) });
      else if (!store.numbersLeft('INV')) notify('No numbers left', store.NUMBERS_FULL);
    } else if (made && pick === `Open ${made.number}`) {
      router.push({ pathname: '/doc/[id]', params: docLink(made.id, store.getState().era) });
    } else if (pick === 'Duplicate') {
      const next = store.duplicate(id);
      const kind = store.getState().data.docs.find(d => d.id === id)?.kind;
      if (next != null) router.replace({ pathname: '/doc/[id]', params: docLink(next, store.getState().era) });
      else if (kind && !store.numbersLeft(kind)) notify('No numbers left', store.NUMBERS_FULL);
    } else if (pick === 'Delete') {
      // Asked about the document as it is now, and deleted only if it is still that way when the answer comes.
      for (;;) {
        const now = current();
        if (!now) return;
        const yes = await confirm(`Delete ${now.number}?`, ops.deleteQuestion(now), 'Delete', true, 'Keep');
        if (!yes || !current()) return;
        if (store.deleteDoc(id, now.status)) break;
      }
      haptic.decide();
      if (router.canGoBack()) router.back();
      else router.replace('/');
    }
  };

  return (
    <Pressable accessibilityRole="button" accessibilityLabel="More" hitSlop={12} style={styles.icon} onPress={open}>
      <Icon name="ellipsis.circle" color={c.text} />
    </Pressable>
  );
}

/** A client's Delete button. Their documents stay. */
export function ClientDelete({ id }: { id: number }) {
  const c = useColors();
  const router = useRouter();
  const era = useStore(s => s.era);
  const client = useStore(s => s.data.clients.find(x => x.id === id));
  if (!client) return null;
  const current = () => {
    const s = store.getState();
    return s.era === era && !s.loadFailed && s.data.clients.includes(client) ? s : null;
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Delete client"
      hitSlop={10}
      style={styles.text}
      onPress={async () => {
        const before = current();
        if (!before) return;
        const linked = before.data.docs.filter(d => d.clientId === id);
        const docs = linked.length;
        const yes = await confirm(
          'Delete this client?',
          docs
            ? `Their ${docs === 1 ? 'document stays' : `${docs} documents stay`} in your lists and the spreadsheet, still showing this client’s name and details.`
            : 'They are on no documents.',
          'Delete',
          true,
          'Keep',
        );
        if (!yes) return;
        const now = current();
        if (!now) return;
        const currentLinks = now.data.docs.filter(d => d.clientId === id);
        if (currentLinks.length !== linked.length || currentLinks.some((d, n) => d.id !== linked[n].id)) {
          notify('Client documents changed', 'Try again to review which documents will keep this client’s details.');
          return;
        }
        store.deleteClient(id);
        if (router.canGoBack()) router.back();
        else router.replace('/');
      }}>
      <Text style={[styles.label, { color: c.toss }]}>Delete</Text>
    </Pressable>
  );
}

/** iOS 26 puts header buttons in its own glass bubble, so text buttons get a little room inside it. */
const GLASS = Platform.OS === 'ios' && parseInt(String(Platform.Version), 10) >= 26;

const styles = StyleSheet.create({
  icon: { padding: 4 },
  text: { paddingHorizontal: GLASS ? 8 : 0, paddingVertical: 4 },
  label: { fontSize: 17, lineHeight: 22 },
});
