/// <reference types="jest" />
/// <reference types="node" />
/* eslint-disable @typescript-eslint/no-require-imports */
// Rule 42c / pass B4: the files the live 1.0.1 build writes open in this version.
// The fixtures were written by the 1.0.1 source itself (git 7fe64c2), not typed by hand: its own store saved
// plainbill.json and the keychain "sent" list, its own exportBackup and csv made the backup and the spreadsheet,
// and its own docTotals gave the totals the owner saw.
import fs from 'fs';
import path from 'path';

const dir = path.join(__dirname, 'fixtures');
const fixture = (n: string) => fs.readFileSync(path.join(dir, n), 'utf8');
const SAVED = fixture('saved-v1.0.1.json');
const BACKUP = fixture('backup-v1.0.1.json');
const SENT = fixture('keychain-sent-v1.0.1.txt');
const CSV = fixture('csv-v1.0.1.csv');
const OLD_TOTALS = JSON.parse(fixture('totals-v1.0.1.json')) as Record<string, string>;

const mockFiles: Record<string, string> = {};
const mockSecrets: Record<string, string> = {};
jest.mock('../storage', () => ({
  readText: async (n: string) => (n in mockFiles ? mockFiles[n] : null),
  writeText: async (n: string, t: string) => {
    mockFiles[n] = t;
  },
  readSecret: async (k: string) => (k in mockSecrets ? mockSecrets[k] : null),
  writeSecret: async (k: string, v: string) => {
    mockSecrets[k] = v;
    return true;
  },
}));

type Raw = { business: Record<string, unknown>; docs: Record<string, unknown>[] } & Record<string, unknown>;
/** 1.0.1 kept two-decimal rates (taxBp 825 = 8.25%); 1.0.2 keeps three (taxRate 8250), and adds an empty tax number.
 *  A document in a currency without cents (JPY) is marked to keep 1.0.1's rounding to the cent, so its amounts stay
 *  as issued. */
function upgraded(old: Raw) {
  const { defaultTaxBp, ...business } = old.business;
  return {
    ...old,
    business: { ...business, defaultTaxRate: (defaultTaxBp as number) * 10, taxId: '' },
    docs: old.docs.map(({ taxBp, discountBp, ...d }) => ({
      ...d,
      taxRate: (taxBp as number) * 10,
      discountRate: (discountBp as number) * 10,
      ...(require('../money').stepOf(d.currency as string) > 1n ? { centRound: true } : {}),
    })),
  };
}
const renamed = (keys: string[]) => keys.map(k => k.replace(/Bp$/, 'Rate')).sort();

async function open() {
  jest.resetModules();
  for (const k of Object.keys(mockFiles)) delete mockFiles[k];
  mockFiles['plainbill.json'] = SAVED;
  mockSecrets['sent'] = SENT;
  const store = require('../store') as typeof import('../store');
  await store.init();
  return store;
}

describe('42c: upgrading from the live 1.0.1', () => {
  it('opens the 1.0.1 data file whole: nothing repaired, nothing lost, saving not locked', async () => {
    const store = await open();
    const s = store.getState();
    expect(s.loadFailed).toBe(false);
    expect(s.repaired).toBe(0);
    const { v, ...old } = JSON.parse(SAVED);
    expect(v).toBe(1);
    expect(s.data).toEqual(upgraded(old));
    expect(s.sent).toEqual(['2026-11:INV-0001', '2026-11:INV-0002']);
  });

  it('keeps numbering on from 1.0.1 and saves a file of the same shape', async () => {
    const store = await open();
    const id = store.createDoc('INV');
    expect(store.getState().data.docs.find(d => d.id === id)!.number).toBe('INV-0005');
    expect(store.createDoc('EST')).toBeGreaterThan(Math.max(...JSON.parse(SAVED).docs.map((d: { id: number }) => d.id)));
    expect(await store.flush()).toBe(true);
    const saved = JSON.parse(mockFiles['plainbill.json']!);
    const old = JSON.parse(SAVED);
    expect(saved.v).toBe(1);
    expect(Object.keys(saved.business).sort()).toEqual(expect.arrayContaining(renamed(Object.keys(old.business))));
    expect(Object.keys(saved.docs[0]).sort()).toEqual(expect.arrayContaining(renamed(Object.keys(old.docs[0]))));
  });

  it('the free sends already used in 1.0.1 still count', () => {
    const sends = require('../sends') as typeof import('../sends');
    const list = sends.parseSent(SENT);
    const nov = new Date(2026, 10, 20, 12);
    expect(sends.left(list, nov)).toBe(1);
    expect(sends.canSend(list, false, nov, 'INV-0001')).toBe(true); // a resend of a counted invoice is free
    expect(sends.canSend(sends.countSend(list, nov, 'INV-0003'), false, nov, 'INV-0004')).toBe(false);
  });

  it('a 1.0.1 backup restores the same data and sends list', () => {
    const backup = require('../backup') as typeof import('../backup');
    const c = backup.readBackup(BACKUP);
    const { v: _v, lastId: _l, ...old } = JSON.parse(SAVED); // a backup never carried lastId: restore recomputes it
    expect(c.data).toEqual(upgraded(old));
    expect(c.sent).toEqual(['2026-11:INV-0001', '2026-11:INV-0002']);
  });

  it('every total is the one 1.0.1 showed, the yen invoice included: an update never changes an issued amount', () => {
    const model = require('../model') as typeof import('../model');
    const backup = require('../backup') as typeof import('../backup');
    const { v: _v, ...raw } = JSON.parse(SAVED);
    const data = upgraded(raw);
    for (const doc of data.docs as unknown as import('../model').Doc[]) {
      const now = String(model.docTotals(doc, raw.items).total);
      if (doc.currency === 'JPY') expect(OLD_TOTALS[doc.number]).toBe('110550'); // ¥1,105.50 in 1.0.1, kept as issued
      expect(now).toBe(OLD_TOTALS[doc.number]);
    }
    const oldRows = CSV.split('\r\n');
    const newRows = backup.csv(data as unknown as import('../model').Data).split('\r\n');
    expect(newRows).toHaveLength(oldRows.length);
    newRows.forEach((r, i) => expect(r).toBe(oldRows[i]));
  });
});
