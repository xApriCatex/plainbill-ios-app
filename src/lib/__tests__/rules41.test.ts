/// <reference types="node" />
// APP-CHECKLIST 41y: a backup is a way in, so it enforces the same limits as the phone's own file loader
// (repair.ts). A value the loader would repair or leave out on the next launch is refused before anything is
// replaced; a backup the app made itself still restores whole (save, then reopen).
import { readFileSync } from 'fs';
import { join } from 'path';

import { exportBackup, readBackup } from '../backup';
import { repairData } from '../repair';

const demo = readFileSync(join(__dirname, 'fixtures', 'demo-backup-uk.json'), 'utf8');
const edit = (f: (o: any) => void): string => {
  const o = JSON.parse(demo);
  f(o);
  return JSON.stringify(o);
};

describe('a backup is held to the file loader limits (41y)', () => {
  it('refuses a business currency that is not a three-letter code', () => {
    expect(() => readBackup(edit(o => (o.business.currency = 'banana')))).toThrow(/out of range/);
  });
  it('refuses a document whose currency the loader would change', () => {
    expect(() => readBackup(edit(o => (o.docs[0].currency = 'gbp')))).toThrow(/out of range/);
  });
  it('refuses a blank document number, which the loader would drop (losing the invoice)', () => {
    expect(() => readBackup(edit(o => (o.docs[0].number = '  ')))).toThrow(/out of range/);
  });
  it('refuses a negative edit time and a zero estimate link', () => {
    expect(() => readBackup(edit(o => (o.docs[0].updatedAt = -5)))).toThrow(/out of range/);
    expect(() => readBackup(edit(o => (o.docs[0].fromEstimateId = 0)))).toThrow(/out of range/);
  });
  it('still restores the demo backup, and a backup the app makes reopens with nothing for the loader to fix', () => {
    const c = readBackup(demo);
    expect(c.data.docs.length).toBeGreaterThan(5);
    const again = readBackup(exportBackup(c.data, c.logo, 1_800_000_000_000));
    expect(again.data).toEqual(c.data);
    expect(repairData(again.data, 'USD', 0)?.fixed).toBe(0);
  });
});
