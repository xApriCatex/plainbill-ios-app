// One invoice or estimate: client, dates, lines (with earlier lines offered as you type), discount, tax, notes, and
// Send PDF. Everything saves as it is typed. A brand-new document left with nothing in it is thrown away.
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { oncePerBurst } from '@/lib/burst';
import { decimalMark, decimalsNote, editText, format, FULL_RATE, lineTotal, parseCents, parseMilli, parseRate, plainCents, plainMilli, plainRate } from '@/lib/money';
import { clearInvalid, markInvalid } from '@/lib/invalid';
import { docLink, docTotals, itemsOf, openedIn, overdue, roundingOf, shownClient, type Item } from '@/lib/model';
import { dueFrom, suggestions } from '@/lib/ops';
import { sentThisSession, type Outcome } from '@/lib/send';
import * as store from '@/lib/store';
import { getState, useStore } from '@/lib/store';
import { Button } from '@/ui/Button';
import { DateField } from '@/ui/DateField';
import { stoppedByRed } from '@/ui/docActions';
import { Field, NumberField } from '@/ui/Field';
import { Icon } from '@/ui/Icon';
import { SaveNote } from '@/ui/SaveNote';
import { SentCard, sentWords } from '@/ui/SentCard';
import { StatusLabel } from '@/ui/StatusLabel';
import { haptic, useColors } from '@/ui/theme';
import { usePageTop } from '@/ui/usePageTop';
import { takeSent, useSendPdf, useVisit } from '@/ui/useSendPdf';
import { useBigText } from '@/ui/bigText';
import { est, Tax } from '@/lib/words';
import { afterSend } from '@/lib/rate';

const MARK = decimalMark();
const showMoney = (n: number) => editText(plainCents(n), MARK);
const readMoney = (t: string) => parseCents(t, MARK);
const showQty = (n: number) => editText(plainMilli(n), MARK);
const readQty = (t: string) => parseMilli(t, MARK);
const showPct = (n: number) => editText(plainRate(n), MARK);
const readPct = (t: string) => parseRate(t, MARK);
/** A discount above 100% would make the total negative. */
const readDiscount = (t: string) => {
  const v = parseRate(t, MARK);
  return v != null && v <= FULL_RATE ? v : null;
};

/** Rule 41r: read again when the rating prompt is due. It is still a good send while the document stands as sent and no
 *  warning is up. */
function stillGood(id: number, era: number) {
  const s = getState();
  const doc = s.data.docs.find(d => d.id === id);
  return s.era === era && !!doc && doc.status !== 'DRAFT' && !s.loadFailed && !s.saveFailed && !s.saveWaiting && !s.allowanceUnread && !s.cleanupFailed;
}

export default function DocScreen() {
  const one = useBigText() ? undefined : 1;
  const stacked = useWindowDimensions().width < 360 || !one;
  const c = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id: string; fresh?: string }>();
  const id = Number(params.id);
  const fresh = params.fresh === '1';

  // The book this screen was opened in: after a restore its document counts as gone (rule 43cj).
  const [era] = useState(() => openedIn(params, getState().era));
  const doc = useStore(s => (s.era === era ? s.data.docs.find(d => d.id === id) : undefined));
  const ready = useStore(s => s.ready);
  const loadFailed = useStore(s => s.loadFailed);
  const allItems = useStore(s => s.data.items);
  const clients = useStore(s => s.data.clients);
  const businessName = useStore(s => s.data.business.name);
  const today = useStore(s => s.today);
  const lines = useMemo(() => itemsOf(allItems, id), [allItems, id]);

  // Fields shown in red block every action that uses their saved value, here and in the More menu (rule 43df).
  const [owner] = useState(() => ({}));
  const markBad = useCallback((key: string, isBad: boolean) => markInvalid(id, owner, key, isBad), [id, owner]);
  useEffect(() => () => clearInvalid(owner), [owner]);
  const [focusLine, setFocusLine] = useState<number | null>(null);
  const [typed, setTyped] = useState('');
  const [justSent, setJustSent] = useState('');
  const [barHeight, setBarHeight] = useState(0);
  const scroll = useRef<ScrollViewInstance>(null);

  // Thrown away on leaving only if it was new, never touched, its PDF never left the phone, and no restore came between.
  const touched = useRef(false);
  // The line whose words are being typed. The iPhone keyboard can still change a field as it lets go of it.
  const typingIn = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (fresh && !touched.current && !sentThisSession.has(id) && getState().era === era) store.dropIfEmpty(id);
    },
    [fresh, id, era],
  );
  const touch = () => {
    touched.current = true;
  };

  // Once a PDF has gone, from here or from its preview: shown at the top, and the rating prompt may follow while the
  // person is still looking at it.
  const top = usePageTop();
  const visit = useVisit(); // the rating prompt never outlives the visit the card was shown in
  const celebrate = useCallback(
    (r: Outcome) => {
      touched.current = true;
      const s = getState();
      const sent = s.era === era ? s.data.docs.find(d => d.id === id) : undefined;
      if (r.unsaved || !sent) return;
      haptic.done();
      const words = sentWords(format(docTotals(sent, s.data.items).total, sent.currency), shownClient(sent, s.data.clients)?.name ?? '');
      setJustSent(words);
      scroll.current?.scrollTo({ y: top, animated: true });
      AccessibilityInfo.announceForAccessibility(words);
      const now = visit.current;
      void afterSend(!r.partial, () => visit.current === now && stillGood(id, era));
    },
    [id, era, visit, top],
  );
  const { send, sending } = useSendPdf(id, era, visit, celebrate);
  useFocusEffect(
    useCallback(() => {
      const r = takeSent(id, era);
      if (r) celebrate(r);
    }, [id, era, celebrate]),
  );

  if (!doc) {
    return (
      <View style={[styles.gone, { backgroundColor: c.bg }]}>
        <SaveNote />
        {ready && !loadFailed && <Text style={[styles.body, { color: c.muted }]}>This document is gone.</Text>}
        {ready && <Button label="Back to the list" kind="secondary" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />}
      </View>
    );
  }

  const inv = doc.kind === 'INV';
  const who = shownClient(doc, clients);
  const t = docTotals(doc, allItems);
  const money = (n: bigint | number) => format(n, doc.currency);
  const late = overdue(doc, today);
  const from = doc.fromEstimateId != null ? getState().data.docs.find(d => d.id === doc.fromEstimateId) : undefined;

  const preview = () => {
    if (getState().era !== era || stoppedByRed(id)) return;
    oncePerBurst(`preview:${id}`, () => router.push({ pathname: '/preview/[id]', params: docLink(id, era) }));
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView
        ref={scroll}
        contentInsetAdjustmentBehavior="automatic"
        scrollToOverflowEnabled // for usePageTop
        // The number keyboards have no Done key and cover the Send button: scrolling puts them away.
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.wrap, { paddingBottom: Math.max(140 + insets.bottom, barHeight + 24) }]}>
        <View style={styles.statusRow}>
          <StatusLabel doc={doc} late={late} />
          {from && <Text style={[styles.small, { color: c.muted }]}>From {est} {from.number}</Text>}
        </View>
        <SentCard doc={doc} era={era} late={late} justSent={justSent} />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={who?.name.trim() ? `Client, ${who.name}` : 'Choose a client'}
          onPress={() => {
            touch();
            router.push({ pathname: '/pick/[id]', params: { id: String(id), era: String(era) } });
          }}
          style={({ pressed }) => [styles.card, { backgroundColor: pressed ? c.photoBg : c.card, borderColor: c.line }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.small, { color: c.muted }]}>{inv ? 'Bill to' : 'Prepared for'}</Text>
            <Text style={[styles.main, { color: who?.name.trim() ? c.text : c.muted }]} numberOfLines={one}>
              {who?.name.trim() || (who ? '(no name)' : 'Choose a client')}
            </Text>
            {!!who && !!(who.email.trim() || who.phone.trim()) && (
              <Text style={[styles.small, { color: c.muted }]} numberOfLines={one}>
                {[who.email, who.phone].filter(s => s.trim()).join('  ·  ')}
              </Text>
            )}
          </View>
          <Icon name="chevron.right" size={16} color={c.muted} />
        </Pressable>

        <View style={styles.dates}>
          <DateField
            label="Date"
            day={doc.issueDay}
            onDay={d => {
              touch();
              store.setIssueDay(id, d);
            }}
          />
          {doc.dueDay != null ? (
            <DateField
              label={inv ? 'Due' : 'Valid until'}
              day={doc.dueDay}
              min={doc.issueDay}
              onDay={d => {
                touch();
                store.setDueDay(id, d);
              }}
            />
          ) : (
            <Button
              label={inv ? 'Add a due date' : 'Add a valid-until date'}
              kind="plain"
              onPress={() => store.editDoc(id, { dueDay: dueFrom(doc.issueDay, inv ? 14 : 30) })}
            />
          )}
        </View>

        <Text style={[styles.section, { color: c.text }]}>Lines</Text>
        {!!decimalsNote(doc.currency) && <Text style={[styles.small, { color: c.muted }]}>{decimalsNote(doc.currency)}</Text>}
        {lines.map((it, i) => (
          <LineRow
            key={it.id}
            item={it}
            index={i}
            currency={doc.currency}
            rounding={roundingOf(doc)}
            only={lines.length === 1}
            focused={focusLine === it.id}
            typed={focusLine === it.id ? typed : ''}
            onFocus={() => {
              typingIn.current = it.id;
              setFocusLine(it.id);
              setTyped(it.description);
            }}
            // Hidden a moment after the field lets go, so a tap on an offer still lands on it.
            onBlur={() => {
              if (typingIn.current === it.id) typingIn.current = null;
              setTimeout(() => setFocusLine(f => (f === it.id ? null : f)), 250);
              // The iPhone keyboard can add a space after a picked line (robot run 50414382296): it is not kept.
              const now = getState().era === era ? getState().data.items.find(x => x.id === it.id) : undefined;
              if (now && now.description !== now.description.trimEnd()) store.editItem(it.id, { description: now.description.trimEnd() });
            }}
            onType={s => {
              touch();
              setTyped(s);
              store.editItem(it.id, { description: typingIn.current === it.id ? s : s.trimEnd() });
            }}
            onPick={(description, unitCents) => {
              touch();
              store.editItem(it.id, { description, unitCents });
              setTyped('');
              setFocusLine(null);
              haptic.edge();
            }}
            onChange={change => {
              touch();
              store.editItem(it.id, change);
            }}
            onRemove={() => {
              if (getState().era !== era) return;
              touch();
              store.removeItem(it.id);
            }}
            markBad={markBad}
          />
        ))}
        <Button
          label="+ Add line"
          kind="secondary"
          onPress={() =>
            oncePerBurst(`line:${id}`, () => {
              touch();
              store.addItem(id);
            })
          }
        />

        <View style={styles.pair}>
          <NumberField
            label="Discount %"
            style={{ flex: 1 }}
            value={doc.discountRate}
            show={showPct}
            parse={readDiscount}
            bad="0 to 100"
            onBad={b => markBad('discount', b)}
            onValue={n => {
              touch();
              store.editDoc(id, { discountRate: n });
            }}
          />
          <NumberField
            label={`${Tax} %`}
            style={{ flex: 1 }}
            value={doc.taxRate}
            show={showPct}
            parse={readPct}
            bad="Not a percentage"
            onBad={b => markBad('tax', b)}
            onValue={n => {
              touch();
              store.editDoc(id, { taxRate: n });
            }}
          />
        </View>

        <View style={[styles.card, styles.sums, { backgroundColor: c.card, borderColor: c.line }]}>
          <Sum label="Subtotal" value={money(t.subtotal)} />
          {t.discount !== 0n && <Sum label="Discount" value={money(-t.discount)} />}
          {t.tax !== 0n && <Sum label={Tax} value={money(t.tax)} />}
          <Sum label="Total" value={money(t.total)} strong />
        </View>

        <Field
          label={inv ? 'Notes (payment details, thanks)' : 'Notes'}
          multiline
          testID="notes"
          value={doc.notes}
          onChange={s => {
            touch();
            store.editDoc(id, { notes: s });
          }}
        />

        {!businessName.trim() && (
          <Button label="Your business name is not set: it will be missing from the PDF" kind="plain" onPress={() => router.push('/business')} />
        )}
        <SaveNote ok="Saved as you type. Works offline." />
      </ScrollView>

      <View
        onLayout={e => setBarHeight(e.nativeEvent.layout.height)}
        style={[
          styles.bar,
          stacked && { flexDirection: 'column', alignItems: 'stretch' },
          { paddingBottom: 12 + insets.bottom, backgroundColor: c.bg, borderColor: c.line },
        ]}>
        <View style={stacked ? styles.totalRow : { flex: 1 }}>
          <Text style={[styles.small, { color: c.muted }]}>Total</Text>
          <Text style={[styles.total, { color: c.text }]} numberOfLines={one} adjustsFontSizeToFit={!!one}>
            {money(t.total)}
          </Text>
        </View>
        <View style={[styles.actions, stacked && { flexWrap: 'wrap' }]}>
          <Button label="Preview" kind="secondary" onPress={preview} style={[styles.action, stacked && styles.fill]} />
          <Button label="Send PDF" busy={sending} onPress={send} style={[styles.action, styles.sendAction, stacked && styles.fill]} />
        </View>
      </View>
    </View>
  );
}

function Sum({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  const c = useColors();
  const s = strong ? styles.sumStrong : styles.sumText;
  return (
    <View style={[styles.sumRow, strong && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.line, paddingTop: 8 }]}>
      <Text style={[s, { color: strong ? c.text : c.muted }]}>{label}</Text>
      <Text style={[s, { color: c.text, fontVariant: ['tabular-nums'] }]}>{value}</Text>
    </View>
  );
}

function LineRow({
  item,
  index,
  currency,
  rounding,
  only,
  focused,
  typed,
  onFocus,
  onBlur,
  onType,
  onPick,
  onChange,
  onRemove,
  markBad,
}: {
  item: Item;
  index: number;
  currency: string;
  /** The currency the line is rounded in (none for a document 1.0.1 saved: see Doc.centRound). */
  rounding: string | undefined;
  only: boolean;
  focused: boolean;
  typed: string;
  onFocus: () => void;
  onBlur: () => void;
  onType: (s: string) => void;
  onPick: (description: string, unitCents: number) => void;
  onChange: (change: Partial<Pick<Item, 'qtyMilli' | 'unitCents'>>) => void;
  onRemove: () => void;
  markBad: (key: string, bad: boolean) => void;
}) {
  const one = useBigText() ? undefined : 1;
  const c = useColors();
  const offers = useMemo(() => (focused ? suggestions(getState().data, typed, item.id, 4, currency) : []), [focused, typed, item.id, currency]);
  // A picked suggestion replaces whatever is in the price box, even when its price is the one already stored.
  const [picks, setPicks] = useState(0);
  return (
    <View style={[styles.card, styles.line, { backgroundColor: c.card, borderColor: c.line }]}>
      <View style={styles.lineTop}>
        <Field
          label={`Line ${index + 1}`}
          style={{ flex: 1 }}
          placeholder="What you did or sold"
          value={item.description}
          onChange={onType}
          onFocus={onFocus}
          onBlur={onBlur}
        />
        {!only && (
          <Pressable accessibilityRole="button" accessibilityLabel={`Remove line ${index + 1}`} hitSlop={10} onPress={onRemove} style={styles.remove}>
            <Icon name="xmark.circle.fill" size={20} color={c.muted} />
          </Pressable>
        )}
      </View>
      {offers.length > 0 && (
        <View style={[styles.offers, { borderColor: c.line }]}>
          {offers.map(o => (
            <Pressable
              key={o.description}
              accessibilityRole="button"
              accessibilityLabel={`Use ${o.description}, ${format(o.unitCents, currency)}`}
              onPress={() => {
                setPicks(n => n + 1);
                onPick(o.description, o.unitCents);
              }}
              style={({ pressed }) => [styles.offer, { backgroundColor: pressed ? c.photoBg : 'transparent' }]}>
              <Text style={[styles.body, { color: c.text, flex: 1 }]} numberOfLines={one}>
                {o.description}
              </Text>
              <Text style={[styles.body, { color: c.muted }]}>{format(o.unitCents, currency)}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <View style={[styles.pair, !one && { flexWrap: 'wrap' }]}>
        <NumberField
          label="Qty"
          style={{ flex: 2 }}
          value={item.qtyMilli}
          show={showQty}
          parse={readQty}
          always={item.review === true || item.review === 'qty'}
          onBad={b => markBad(`q${item.id}`, b)}
          onValue={n => onChange({ qtyMilli: n })}
        />
        <NumberField
          label="Price"
          style={{ flex: 3 }}
          keyboardType="numbers-and-punctuation"
          value={item.unitCents}
          show={showMoney}
          parse={readMoney}
          bad="Not an amount"
          always={item.review === true || item.review === 'price'}
          reset={picks}
          onBad={b => markBad(`p${item.id}`, b)}
          onValue={n => onChange({ unitCents: n })}
        />
        <View style={[styles.amount, !one && { flexBasis: '100%', alignItems: 'flex-start' }]}>
          <Text style={[styles.small, { color: c.muted }]}>Amount</Text>
          <Text style={[styles.body, { color: c.text, fontVariant: ['tabular-nums'] }]} numberOfLines={one} adjustsFontSizeToFit={!!one}>
            {format(lineTotal(item.qtyMilli, item.unitCents, rounding), currency)}
          </Text>
        </View>
      </View>
      {item.review && (
        <Text style={[styles.small, { color: c.toss }]}>
          Check this line: a damaged file lost its {item.review === 'price' ? 'price' : item.review === 'qty' ? 'quantity' : 'price and quantity'}.
          Type {item.review === true ? 'them' : 'it'} in again; it cannot be sent until then.
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 16, gap: 14 },
  gone: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  statusRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  main: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  small: { fontSize: 13, lineHeight: 18 },
  body: { fontSize: 16, lineHeight: 22 },
  section: { fontSize: 20, lineHeight: 26, fontWeight: '700', marginTop: 6 },
  dates: { flexDirection: 'row', gap: 24, flexWrap: 'wrap', alignItems: 'flex-end' },
  pair: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  line: { flexDirection: 'column', alignItems: 'stretch', gap: 10 },
  lineTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  remove: { paddingTop: 30 },
  offers: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, overflow: 'hidden' },
  offer: { flexDirection: 'row', gap: 10, paddingHorizontal: 12, paddingVertical: 10, minHeight: 44, alignItems: 'center' },
  amount: { flex: 3, alignItems: 'flex-end', paddingTop: 2 },
  sums: { flexDirection: 'column', alignItems: 'stretch', gap: 6 },
  sumRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  sumText: { fontSize: 16, lineHeight: 22 },
  sumStrong: { fontSize: 18, lineHeight: 24, fontWeight: '700' },
  warn: { borderRadius: 12, padding: 14, gap: 10 },
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  totalRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: 12 },
  actions: { flexDirection: 'row', gap: 10 },
  action: { paddingHorizontal: 14 },
  sendAction: { minWidth: 120 },
  // Only when the bar is stacked: on the phone (not in a browser) a row beside the total whose buttons may grow takes the whole
  // width of the bar, the total has none left and Send PDF runs past the margin.
  fill: { flexGrow: 1 },
  total: { fontSize: 22, lineHeight: 28, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
