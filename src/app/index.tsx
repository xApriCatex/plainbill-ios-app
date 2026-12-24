// Home: invoices, estimates and clients, newest first, with one button to start a new one.
import { useRouter } from 'expo-router';
import { useMemo, useState, type ReactNode } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { oncePerBurst } from '@/lib/burst';
import { format } from '@/lib/money';
import { docLink, docTotals, overdue, shownClient, showDay, statusWord, linesByDoc, type Kind } from '@/lib/model';
import { OLDER_COPY_NOTE, repairNote } from '@/lib/repair';
import { FREE_PER_MONTH, sentIn } from '@/lib/sends';
import * as store from '@/lib/store';
import { useStore } from '@/lib/store';
import { useUnlock } from '@/lib/unlock';
import { notify } from '@/ui/ask';
import { Button } from '@/ui/Button';
import { EmptyArt } from '@/ui/EmptyArt';
import { SaveNote } from '@/ui/SaveNote';
import { StatusLabel } from '@/ui/StatusLabel';
import { haptic, useColors } from '@/ui/theme';
import { useBigText } from '@/ui/bigText';
import { Est, est, usesQuote } from '@/lib/words';

type Tab = 'INV' | 'EST' | 'CLIENTS';
const TABS: [Tab, string][] = [
  ['INV', 'Invoices'],
  ['EST', `${Est}s`],
  ['CLIENTS', 'Clients'],
];

export default function Home() {
  const one = useBigText() ? undefined : 1;
  const c = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<Tab>('INV');
  const ready = useStore(s => s.ready);
  const loadFailed = useStore(s => s.loadFailed);
  const allowanceUnread = useStore(s => s.allowanceUnread);
  const repaired = useStore(s => s.repaired);
  const olderCopy = useStore(s => s.olderCopy);
  const docs = useStore(s => s.data.docs);
  const items = useStore(s => s.data.items);
  const lost = useStore(store.lostRecords);
  const clients = useStore(s => s.data.clients);
  const named = useStore(s => !!s.data.business.name.trim());
  const today = useStore(s => s.today);
  const sentThisMonth = useStore(s => sentIn(s.sent, s.month));
  const { unlimited } = useUnlock();

  const rows = useMemo(() => {
    if (tab === 'CLIENTS') return [];
    const byDoc = linesByDoc(items);
    return docs
      .filter(d => d.kind === tab)
      .sort((a, b) => b.issueDay - a.issueDay || b.id - a.id)
      .map(d => {
        const lines = byDoc.get(d.id) ?? [];
        return { doc: d, who: shownClient(d, clients)?.name.trim() ?? '', total: docTotals(d, lines).total, damaged: lines.some(i => i.review) };
      });
  }, [tab, docs, items, clients]);

  // Sent and not marked paid, added up for each currency, so the list also says what is still to come in. An invoice with an
  // amount lost in a damaged file is never added up: the invoices are counted instead, until the marked line is typed again.
  const unpaid = useMemo(() => {
    const owed = rows.filter(r => r.doc.kind === 'INV' && r.doc.status === 'SENT');
    if (!owed.length) return '';
    const sums = new Map<string, bigint>();
    for (const r of owed) sums.set(r.doc.currency, (sums.get(r.doc.currency) ?? 0n) + r.total);
    const late = owed.filter(r => overdue(r.doc, today)).length;
    const damaged = owed.filter(r => r.damaged);
    const say = (what: string, note: string) => `Not marked paid yet: ${what}${late ? ` (${late} overdue)` : ''}${note}`;
    if (damaged.length) {
      const where = damaged.length === 1 ? damaged[0].doc.number : `${damaged.length} of them`;
      return say(`${owed.length} invoice${owed.length === 1 ? '' : 's'}`, `. No total: a damaged file lost an amount on ${where}.`);
    }
    return say([...sums].map(([code, n]) => format(n, code)).join(' + '), lost ? '. Damaged records may be missing from this.' : '');
  }, [rows, today, lost]);

  const people = useMemo(
    () => [...clients].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id - b.id),
    [clients],
  );

  const openDoc = (id: number, fresh = false) =>
    router.push({ pathname: '/doc/[id]', params: docLink(id, store.getState().era, fresh) });

  // A double tap makes one record (rule 40x).
  const create = () =>
    oncePerBurst(`new:${tab}`, () => {
      haptic.decide();
      if (tab === 'CLIENTS') router.push({ pathname: '/client/[id]', params: { id: String(store.createClient()), era: String(store.getState().era), fresh: '1' } });
      else {
        if (!store.numbersLeft(tab as Kind)) {
          haptic.no();
          notify('No numbers left', store.NUMBERS_FULL);
        } else openDoc(store.createDoc(tab as Kind), true);
      }
    });

  const header = (
    <View style={styles.head}>
      <View style={[styles.segments, { backgroundColor: c.photoBg }]} accessibilityRole="tablist">
        {TABS.map(([key, name]) => {
          const on = tab === key;
          return (
            <Pressable
              key={key}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              aria-selected={on}
              onPress={() => {
                if (!on) haptic.edge();
                setTab(key);
              }}
              style={[styles.segment, on && { backgroundColor: c.card }]}>
              <Text style={[styles.segText, { color: on ? c.text : c.muted, fontWeight: on ? '600' : '500' }]}>{name}</Text>
            </Pressable>
          );
        })}
      </View>
      <SaveNote />
      {repaired > 0 && !loadFailed && (
        <View style={[styles.banner, { backgroundColor: c.banner, gap: 10 }]}>
          <Text style={[styles.bannerText, { color: c.text }]}>{repairNote(repaired)}</Text>
          <Button label="OK" kind="secondary" onPress={store.dismissRepaired} />
        </View>
      )}
      {olderCopy && !loadFailed && (
        <View style={[styles.banner, { backgroundColor: c.banner, gap: 10 }]}>
          <Text style={[styles.bannerText, { color: c.text }]}>{OLDER_COPY_NOTE}</Text>
          <Button label="OK" kind="secondary" onPress={store.dismissOlderCopy} />
        </View>
      )}
      {!named && !loadFailed && (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/business')}
          style={[styles.banner, { backgroundColor: c.card, borderColor: c.line, borderWidth: StyleSheet.hairlineWidth }]}>
          <Text style={[styles.bannerText, { color: c.text }]}>
            Add your business name, contact details and logo once. They go on every PDF.
          </Text>
        </Pressable>
      )}
      {tab === 'INV' && !unlimited && !allowanceUnread && (
        <Text style={[styles.quota, { color: c.muted }]}>
          {Math.min(sentThisMonth, FREE_PER_MONTH)} of {FREE_PER_MONTH} free invoices sent this month. {Est}s are always free.
        </Text>
      )}
      {!!unpaid && !loadFailed && <Text style={[styles.unpaid, { color: c.text }]}>{unpaid}</Text>}
    </View>
  );

  const empty = (
    <View style={styles.emptyBox}>
      {ready && !loadFailed && <EmptyArt kind={tab} />}
      <Text style={[styles.empty, { color: c.muted }]}>
        {!ready
          ? ''
          : tab === 'INV'
            ? 'No invoices yet. Tap New invoice to write your first one.'
            : tab === 'EST'
              ? `No ${est}s yet. ${usesQuote ? 'A' : 'An'} ${est} turns into an invoice in two taps (More, then Turn into invoice) when the job is done.`
              : 'No clients yet. Clients you add are kept for every new document.'}
      </Text>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {tab === 'CLIENTS' ? (
        <FlatList
          contentInsetAdjustmentBehavior="automatic"
          data={people}
          keyExtractor={p => String(p.id)}
          ListHeaderComponent={header}
          ListEmptyComponent={empty}
          contentContainerStyle={{ paddingBottom: 110 + insets.bottom }}
          renderItem={({ item: p }) => {
            const sub = [p.email, p.phone].filter(s => s.trim()).join('  ·  ');
            return (
              <Row onPress={() => router.push({ pathname: '/client/[id]', params: { id: String(p.id), era: String(store.getState().era) } })}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.main, { color: c.text }]} numberOfLines={one}>
                    {p.name.trim() || '(no name)'}
                  </Text>
                  {!!sub && (
                    <Text style={[styles.sub, { color: c.muted }]} numberOfLines={one}>
                      {sub}
                    </Text>
                  )}
                </View>
              </Row>
            );
          }}
        />
      ) : (
        <FlatList
          contentInsetAdjustmentBehavior="automatic"
          data={rows}
          keyExtractor={r => String(r.doc.id)}
          ListHeaderComponent={header}
          ListEmptyComponent={empty}
          contentContainerStyle={{ paddingBottom: 110 + insets.bottom }}
          renderItem={({ item: r }) => {
            const late = overdue(r.doc, today);
            const state = late ? 'Overdue' : statusWord(r.doc);
            return (
              <Row
                onPress={() => openDoc(r.doc.id)}
                label={`${r.who || 'No client'}, ${r.doc.number}, ${format(r.total, r.doc.currency)}, ${state}`}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.main, { color: c.text }]} numberOfLines={one}>
                    {r.who || 'No client'}
                  </Text>
                  <Text style={[styles.sub, { color: c.muted }]} numberOfLines={one}>
                    {r.doc.number} · {showDay(r.doc.issueDay)}
                  </Text>
                </View>
                <View style={[styles.right, one === undefined && styles.rightStacked]}>
                  <Text style={[styles.amount, { color: c.text }]} numberOfLines={one}>
                    {format(r.total, r.doc.currency)}
                  </Text>
                  <StatusLabel doc={r.doc} late={late} />
                </View>
              </Row>
            );
          }}
        />
      )}
      <View style={[styles.bar, { paddingBottom: 12 + insets.bottom, backgroundColor: c.bg }]}>
        <Button
          label={tab === 'INV' ? 'New invoice' : tab === 'EST' ? `New ${est}` : 'New client'}
          disabled={!ready || loadFailed}
          onPress={create}
        />
      </View>
    </View>
  );
}

function Row({ children, onPress, label }: { children: ReactNode; onPress: () => void; label?: string }) {
  const c = useColors();
  const big = useBigText();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.row, big && styles.stacked, { backgroundColor: pressed ? c.photoBg : c.card, borderColor: c.line }]}>
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8, gap: 12 },
  segments: { flexDirection: 'row', borderRadius: 10, padding: 3 },
  segment: { flex: 1, borderRadius: 8, paddingVertical: 7, alignItems: 'center' },
  segText: { fontSize: 15, lineHeight: 20 },
  banner: { borderRadius: 12, padding: 14 },
  bannerText: { fontSize: 15, lineHeight: 21 },
  quota: { fontSize: 13, lineHeight: 18 },
  unpaid: { fontSize: 16, lineHeight: 22, fontWeight: '600', fontVariant: ['tabular-nums'] },
  empty: { fontSize: 16, lineHeight: 22, textAlign: 'center', paddingHorizontal: 32 },
  emptyBox: { paddingTop: 36, gap: 20 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  main: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  sub: { fontSize: 14, lineHeight: 19, marginTop: 2, fontVariant: ['tabular-nums'] },
  right: { alignItems: 'flex-end', maxWidth: '50%', gap: 4 },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: 4 },
  rightStacked: { alignItems: 'flex-start', maxWidth: '100%' },
  amount: { fontSize: 17, lineHeight: 22, fontWeight: '600', fontVariant: ['tabular-nums'] },
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 10 },
});
