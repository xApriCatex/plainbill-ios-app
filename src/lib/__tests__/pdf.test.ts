/// <reference types="node" />
// The PDF page built from the store demo data (the Android app's demo backup). With PB_PDF_OUT set, the HTML is also
// written there, for the store screenshot of the PDF (tools/pb-storeshots.js).
import fs from 'fs';
import path from 'path';
import { readBackup } from '../backup';
import { docTotals, itemsOf } from '../model';
import { format } from '../money';
import { esc, pdfHtml } from '../pdf';

const demo = path.join(__dirname, '../../../../../../../Apps/Plainbill/store/demo-backup.json');

test('the demo invoice prints with its client, lines and total', () => {
  const { data } = readBackup(fs.readFileSync(demo, 'utf8'));
  const doc = data.docs.find(d => d.number === 'INV-0013')!;
  const html = pdfHtml(data, doc.id, null, 'en-US');
  expect(html).toContain('INV-0013');
  expect(html).toContain('Oak Lane Carpentry');
  const lines = itemsOf(data.items, doc.id);
  expect(lines.length).toBeGreaterThan(0);
  for (const l of lines) if (l.description.trim()) expect(html).toContain(esc(l.description.trim()));
  expect(html).toContain(esc(format(docTotals(doc, data.items).total, doc.currency, 'en-US')));
  expect(html).not.toContain('undefined');
  expect(html).not.toContain('NaN');
  const out = process.env.PB_PDF_OUT;
  if (out) fs.writeFileSync(out, html);
});
