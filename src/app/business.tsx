// My business: what goes on every PDF (name, contact, logo, payment notes), defaults for new documents, the
// backup, restore and spreadsheet export, Unlimited, and the privacy policy.
import * as DocumentPicker from 'expo-document-picker';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useRef, useState } from 'react';
import { Image, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';

import { pickerWait } from '@/lib/picker';
import { logoSrc, readPicked } from '@/lib/files';
import { canBillIn, decimalMark, editText, isCurrency, minorUnits, parseRate, plainRate } from '@/lib/money';
import { FREE_PER_MONTH, sentIn } from '@/lib/sends';
import { sendBackup, sendCsv } from '@/lib/send';
import * as store from '@/lib/store';
import { useStore } from '@/lib/store';
import { Est, est, Tax, TaxId } from '@/lib/words';
import { PRIVACY, restore as restorePurchase, SITE, useUnlock } from '@/lib/unlock';
import { confirm, notify } from '@/ui/ask';
import { Button } from '@/ui/Button';
import { Field, NumberField } from '@/ui/Field';
import { SaveNote } from '@/ui/SaveNote';
import { haptic, useColors } from '@/ui/theme';
import { errorWords } from '@/lib/error-words';

const MARK = decimalMark();
const CONTACT = 'apricate00@gmail.com';

export default function BusinessScreen() {
  const c = useColors();
  const router = useRouter();
  const b = useStore(s => s.data.business);
  const sentThisMonth = useStore(s => sentIn(s.sent, s.month));
  const { unlimited, busy: buying } = useUnlock();
  const [currency, setCurrency] = useState(b.currency);
  // A restore (or the saved file arriving after this screen opened) changes the business: the box follows it.
  // Adjusted during render (React's pattern for state that follows a prop), not in an effect.
  const [shownFor, setShownFor] = useState(b.currency);
  if (shownFor !== b.currency) {
    setShownFor(b.currency);
    setCurrency(b.currency);
  }
  const [busy, setBusy] = useState<null | 'logo' | 'backup' | 'restore' | 'csv' | 'purchase'>(null);

  const picking = useRef<ReturnType<typeof pickerWait> | null>(null);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => () => picking.current?.cancel(), []);

  function startPicker(kind: 'logo' | 'restore') {
    if (busy || picking.current) return null;
    setBusy(kind);
    setWaiting(true);
    const job = pickerWait(() => {
      picking.current = null;
      setWaiting(false);
      setBusy(null);
    });
    picking.current = job;
    return job;
  }

  const waitNote = waiting && (
    <>
      <Text style={[styles.body, { color: c.muted }]}>{busy === 'logo' ? 'Waiting for the picture.' : 'Waiting for the backup file.'}</Text>
      <Button label="Stop waiting" kind="plain" onPress={() => picking.current?.cancel()} />
    </>
  );

  const edit = (change: Parameters<typeof store.editBusiness>[0]) => store.editBusiness(change);
  const logo = logoSrc(b.logo);
  const code = currency.trim().toUpperCase();
  const currencyOk = canBillIn(code);
  // Amounts are kept to the cent, so a currency with three decimals (KWD, BHD, OMR...) is not offered.
  const currencyError = currencyOk
    ? null
    : isCurrency(code)
      ? `Plainbill keeps amounts to the cent, so it cannot bill in ${code} (${minorUnits(code)} decimal places).`
      : 'A three-letter code, like USD';

  const pickLogo = async () => {
    const { era, data } = store.getState();
    const job = startPicker('logo');
    if (!job) return;
    try {
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
      if (r.canceled || !r.assets[0]) return;
      const a = r.assets[0];
      if (!job.keep(a.uri)) return;
      const wide = (a.width ?? 0) >= (a.height ?? 0);
      const out = await manipulateAsync(a.uri, [{ resize: wide ? { width: 600 } : { height: 600 } }], {
        format: SaveFormat.PNG,
        base64: true,
      });
      if (!job.keep(out.uri)) return;
      if (!out.base64) throw new Error('no picture data');
      const now = store.getState();
      if (now.era !== era || now.data.business.logo !== data.business.logo) return;
      // Rule 43s: the success tap only when the logo is saved; a failed save shows the not-saved banner instead.
      const saved = await store.setLogo(out.base64, 'png', job.active);
      if (!job.active()) return;
      if (saved) haptic.done();
      else haptic.no();
    } catch (e) {
      if (!job.active()) return;
      haptic.no();
      notify('The logo was not added', errorWords(e, 'That picture could not be read. Try another one.'));
    } finally {
      job.finish();
    }
  };

  const run = async (what: 'backup' | 'csv') => {
    setBusy(what);
    const r = await (what === 'backup' ? sendBackup() : sendCsv());
    setBusy(null);
    if (r.result === 'failed') {
      haptic.no();
      notify(what === 'backup' ? 'The backup was not made' : 'The spreadsheet was not made', r.message); // raw-ok: send.ts words it
    } else if (r.result === 'sent') haptic.done();
  };

  const restoreBackup = async () => {
    const job = startPicker('restore');
    if (!job) return;
    try {
      const r = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'public.json', 'public.data', '*/*'], copyToCacheDirectory: true });
      if (r.canceled || !r.assets[0]) return;
      if (!job.keep(r.assets[0].uri)) return;
      let contents;
      try {
        const text = await readPicked(r.assets[0].uri);
        if (!job.active()) return;
        contents = store.readBackupText(text);
      } catch (e) {
        if (!job.active()) return;
        haptic.no();
        notify('Nothing was restored', errorWords(e));
        return;
      }
      setWaiting(false);
      const before = store.getState().data;
      const yes = await confirm(
        'Replace what is on this phone?',
        `The backup has ${contents.summary}. Everything Plainbill holds on this phone now will be replaced by it. If you are not sure, make a backup of this phone first.${contents.note ? `\n\n${contents.note}` : ''}`,
        'Replace',
        true,
      );
      if (!yes || !job.active()) return;
      if (store.getState().data !== before) {
        notify('Your data changed', 'Try again to review the backup before replacing your current data.');
        return;
      }
      await store.restore(contents);
      setCurrency(store.getState().data.business.currency);
      haptic.done();
      notify('Backup restored', `Plainbill now holds ${contents.summary}.${contents.note ? ` ${contents.note}` : ''}`);
    } catch (e) {
      if (!job.active()) return;
      haptic.no();
      const message = errorWords(e);
      notify(message === store.RESTORE_CHANGES_UNSAVED ? 'Changes not saved yet' : 'Nothing was restored', message);
    } finally {
      job.finish();
    }
  };

  const restoreBought = async () => {
    setBusy('purchase');
    const r = await restorePurchase();
    setBusy(null);
    if (r === 'restored') notify('Unlimited is on', 'Thank you for supporting Plainbill.');
    else if (r === 'none') notify('No earlier purchase found', 'This Apple Account has not bought Unlimited.');
    else notify('Couldn’t check with the App Store', 'Check your connection and try again.');
  };

  return (
    <ScrollView
      style={{ backgroundColor: c.bg }}
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.wrap}>
      <Text style={[styles.lead, { color: c.muted }]}>This goes at the top of every PDF you send.</Text>
      <Field label="Business name" placeholder="Your name or business name" value={b.name} onChange={name => edit({ name })} autoCapitalize="words" textContentType="organizationName" />
      <Field label="Address" multiline value={b.address} onChange={address => edit({ address })} textContentType="fullStreetAddress" />
      <Field
        label="Email"
        value={b.email}
        onChange={email => edit({ email })}
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
        textContentType="emailAddress"
      />
      <Field label="Phone" value={b.phone} onChange={phone => edit({ phone })} keyboardType="phone-pad" textContentType="telephoneNumber" />
      <Field
        label={`${TaxId} (if registered)`}
        value={b.taxId}
        onChange={taxId => edit({ taxId })}
        autoCapitalize="characters"
        autoComplete="off"
        note={`Printed under your details on every invoice and ${est}.`}
      />

      <View style={[styles.card, { backgroundColor: c.card, borderColor: c.line }]}>
        <Text style={[styles.label, { color: c.muted }]}>Logo</Text>
        {logo ? (
          <Image source={{ uri: logo }} style={styles.logo} resizeMode="contain" accessibilityLabel="Your logo" />
        ) : b.logo ? (
          // Saved as the logo, but its file is gone from the phone: said plainly, never shown as "no logo".
          <Text style={[styles.body, { color: c.toss }]}>The logo file is missing from this phone. Add it again, or remove it.</Text>
        ) : (
          <Text style={[styles.body, { color: c.muted }]}>No logo yet. It goes in the top corner of the PDF.</Text>
        )}
        <View style={styles.pair}>
          <Button label={logo ? 'Change logo' : 'Add logo'} kind="secondary" busy={busy === 'logo'} disabled={!!busy} onPress={pickLogo} style={{ flex: 1 }} />
          {(logo || b.logo) && <Button label="Remove logo" kind="plain" onPress={() => void store.setLogo(null)} style={{ flex: 1 }} />}
        </View>
        {busy === 'logo' && waitNote}
      </View>

      <Field
        label="Payment notes (bank details, how to pay)"
        multiline
        value={b.paymentNotes}
        onChange={paymentNotes => edit({ paymentNotes })}
        note="Added to each new invoice, where you can change it. Invoices already made keep their own."
      />

      <Text style={[styles.section, { color: c.text }]}>New documents</Text>
      <View style={styles.pair}>
        <Field
          label="Currency for new documents"
          placeholder="Enter a code"
          style={{ flex: 1 }}
          value={currency}
          autoCapitalize="characters"
          error={currencyError}
          onChange={t => {
            setCurrency(t);
            const typed = t.trim().toUpperCase();
            if (canBillIn(typed)) edit({ currency: typed });
          }}
          onBlur={() => {
            if (currencyOk) setCurrency(code);
          }}
        />
        <NumberField
          label={`Usual ${Tax === 'Tax' ? 'tax' : Tax} %`}
          style={{ flex: 1 }}
          value={b.defaultTaxRate}
          show={n => editText(plainRate(n), MARK)}
          parse={t => parseRate(t, MARK)}
          bad="Not a percentage"
          onValue={defaultTaxRate => edit({ defaultTaxRate })}
        />
      </View>

      <Text style={[styles.section, { color: c.text }]}>Your data</Text>
      <Text style={[styles.body, { color: c.muted }]}>
        Everything stays on this phone. A backup file holds all of it; keep a copy somewhere else, like Files or your email,
        so a lost phone does not lose your invoices.
      </Text>
      <Button label="Back up" kind="secondary" busy={busy === 'backup'} disabled={!!busy && busy !== 'backup'} onPress={() => run('backup')} />
      <Button label="Restore" kind="secondary" busy={busy === 'restore'} disabled={!!busy && busy !== 'restore'} onPress={restoreBackup} />
      {busy === 'restore' && waitNote}
      <Button label="Export spreadsheet (CSV)" kind="secondary" busy={busy === 'csv'} disabled={!!busy && busy !== 'csv'} onPress={() => run('csv')} />

      <Text style={[styles.section, { color: c.text }]}>Plan</Text>
      <Text style={[styles.body, { color: c.muted }]}>
        {unlimited
          ? 'Unlimited is on. Thank you for supporting Plainbill.'
          : `Free: ${Math.min(sentThisMonth, FREE_PER_MONTH)} of ${FREE_PER_MONTH} invoices sent this month. ${Est}s are always unlimited.`}
      </Text>
      {!unlimited && <Button label="Get Unlimited" onPress={() => router.push('/unlock')} />}
      <Button label="Restore purchase" kind="plain" busy={busy === 'purchase'} disabled={buying || !!busy} onPress={restoreBought} />

      <View style={{ marginTop: 10 }}>
        <SaveNote ok="Saved as you type. Plainbill never uploads your details: they go only where you choose to share them." />
      </View>
      <View style={styles.links}>
        <Button label="Privacy policy" kind="plain" onPress={() => WebBrowser.openBrowserAsync(PRIVACY)} />
        <Button label="Help" kind="plain" onPress={() => WebBrowser.openBrowserAsync(SITE)} />
        <Button label={`Contact: ${CONTACT}`} kind="plain" onPress={() => Linking.openURL(`mailto:${CONTACT}?subject=Plainbill`).catch(() => notify('Write to', CONTACT))} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 16, gap: 14, paddingBottom: 48 },
  lead: { fontSize: 15, lineHeight: 21 },
  section: { fontSize: 20, lineHeight: 26, fontWeight: '700', marginTop: 10 },
  body: { fontSize: 16, lineHeight: 22 },
  small: { fontSize: 13, lineHeight: 18, textAlign: 'center', marginTop: 10 },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '500' },
  card: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 12 },
  logo: { width: '100%', height: 96 },
  pair: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  links: { alignItems: 'center', gap: 0 },
});
