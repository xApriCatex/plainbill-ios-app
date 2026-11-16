/// <reference types="node" />
// The PDF page built from the store demo data (the Android app's demo backup). With PB_PDF_OUT set, the HTML is also
// written there, for the store screenshot of the PDF (tools/pb-storeshots.js).
import fs from 'fs';
import path from 'path';
import { readBackup } from '../backup';
import { docTotals, itemsOf } from '../model';
import { format } from '../money';
import { esc, pdfHtml } from '../pdf';

// The UK print is made on a UK phone: Quote and VAT come from the phone's region (src/lib/words.ts).
jest.mock('expo-localization', () => ({
  getLocales: () => [process.env.PB_DEMO === 'uk' ? { languageTag: 'en-GB', regionCode: 'GB' } : { languageTag: 'en-US', regionCode: 'US' }],
}));

// PB_DEMO=uk prints the UK store's demo (demo-backup-uk.json, en-GB) instead.
const uk = process.env.PB_DEMO === 'uk';
// The store's demo lives with Plainbill Android (Projects/Apps/Plainbill/store); found by walking up, so a copy of
// the app folder at another depth (a mutation-test sandbox) still finds it.
const demoName = `Apps/Plainbill/store/demo-backup${uk ? '-uk' : ''}.json`;
let up = __dirname;
while (!fs.existsSync(path.join(up, demoName)) && path.dirname(up) !== up) up = path.dirname(up);
const demo = path.join(up, demoName);
const loc = uk ? 'en-GB' : 'en-US';

test('the demo invoice prints with its client, lines and total', () => {
  const { data } = readBackup(fs.readFileSync(demo, 'utf8'));
  const doc = data.docs.find(d => d.number === 'INV-0013')!;
  const html = pdfHtml(data, doc.id, null, loc);
  expect(html).toContain('INV-0013');
  expect(html).toContain(uk ? 'Oak Lane Joinery' : 'Oak Lane Carpentry');
  const lines = itemsOf(data.items, doc.id);
  expect(lines.length).toBeGreaterThan(0);
  for (const l of lines) if (l.description.trim()) expect(html).toContain(esc(l.description.trim()));
  expect(html).toContain(esc(format(docTotals(doc, data.items).total, doc.currency, loc)));
  expect(html).not.toContain('undefined');
  expect(html).not.toContain('NaN');
  const out = process.env.PB_PDF_OUT;
  if (out) fs.writeFileSync(out, html);
});
