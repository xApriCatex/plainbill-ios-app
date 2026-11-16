/// <reference types="node" />
// The business's tax number (VAT number on a UK phone): printed under the business details when filled, absent when
// empty; older backups and saved files without it load as empty, not as damage; a backup keeps it.
import fs from 'fs';
import path from 'path';

jest.mock('expo-localization', () => ({ getLocales: () => [{ languageTag: 'en-GB', regionCode: 'GB' }] }));

import { exportBackup, readBackup } from '../backup';
import { pdfHtml } from '../pdf';
import { repairData } from '../repair';

// A copy of Plainbill Android's UK demo backup (Apps/Plainbill/store), made before the tax number existed. Kept
// here so the test does not depend on where the app folder sits (a mutation-test copy moved it and broke the path).

const demo = fs.readFileSync(path.join(__dirname, 'fixtures/demo-backup-uk.json'), 'utf8');

test('a backup made before the field loads with no tax number, and nothing is called damaged', () => {
  expect(JSON.parse(demo).business.taxId).toBeUndefined();
  expect(readBackup(demo).data.business.taxId).toBe('');
});

test('the PDF prints "VAT number ..." only when one is filled in', () => {
  const { data } = readBackup(demo);
  const doc = data.docs.find(d => d.number === 'INV-0013')!;
  expect(pdfHtml(data, doc.id, null, 'en-GB')).not.toContain('VAT number');
  data.business.taxId = '  GB123 4567 89 ';
  expect(pdfHtml(data, doc.id, null, 'en-GB')).toContain('VAT number GB123 4567 89');
  data.business.taxId = '<b>GB1</b>';
  expect(pdfHtml(data, doc.id, null, 'en-GB')).toContain('VAT number &lt;b&gt;GB1&lt;/b&gt;');
});

test('a backup keeps the tax number', () => {
  const { data } = readBackup(demo);
  data.business.taxId = 'GB123456789';
  expect(readBackup(exportBackup(data, null)).data.business.taxId).toBe('GB123456789');
});

test('a saved file from before the field is not counted as repaired', () => {
  const { data } = readBackup(demo);
  const raw = JSON.parse(JSON.stringify(data));
  delete raw.business.taxId;
  const r = repairData(raw, 'GBP', 20000)!;
  expect(r.data.business.taxId).toBe('');
  expect(r.fixed).toBe(repairData(JSON.parse(JSON.stringify(data)), 'GBP', 20000)!.fixed);
  raw.business.taxId = 42;
  expect(repairData(raw, 'GBP', 20000)!.data.business.taxId).toBe('');
});
