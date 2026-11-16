/// <reference types="jest" />
// APP-CHECKLIST rules 40w, 40x, 40y and 41 (record level). 40z is in native.test.ts, 41 at start-up in load.test.ts;
// the double tap (40x) is also walked in the web preview by tools/pb-personas.js ("double-tap").
import { BURST_MS, oncePerBurst, _resetBursts } from '../burst';
import { dateOfDay, dayOf, emptyBusiness, isoDay, overdue, showDay, type Data } from '../model';
import * as ops from '../ops';
import { repairData } from '../repair';

const fresh = (): Data => ({ business: { ...emptyBusiness('USD'), name: 'Acme' }, clients: [], docs: [], items: [] });

describe('40w: a record tied to a day keeps its calendar day', () => {
  const realTz = process.env.TZ;
  afterAll(() => {
    process.env.TZ = realTz;
  });
  // Far ahead and far behind UTC, half and quarter hours, DST that starts or ends at midnight (Santiago, Havana),
  // a half-hour DST shift (Lord Howe), and the southern hemisphere.
  const zones = ['UTC', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Kolkata', 'Asia/Kathmandu', 'America/Santiago',
    'America/Havana', 'Australia/Lord_Howe', 'Europe/London', 'America/New_York', 'Australia/Sydney'];

  it('every day from 2026 to 2028 reads back as the same day in every zone, so a picked date never slips', () => {
    for (const tz of zones) {
      process.env.TZ = tz;
      for (let day = dayOf(new Date(2026, 0, 1)); day < dayOf(new Date(2029, 0, 1)); day++) {
        const local = dateOfDay(day);
        if (dayOf(local) !== day) throw new Error(`${tz}: day ${isoDay(day)} came back as ${isoDay(dayOf(local))}`);
        if (`${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}` !== isoDay(day))
          throw new Error(`${tz}: ${isoDay(day)} shows as ${local.toDateString()}`);
      }
    }
  });

  it('an invoice made late on the 30th in Sydney is still dated the 30th after flying to Los Angeles', () => {
    process.env.TZ = 'Australia/Sydney';
    const made = ops.newDoc(fresh(), 'INV', dayOf(new Date(2026, 10, 30, 23, 30)), 1);
    process.env.TZ = 'America/Los_Angeles';
    const doc = made.data.docs[0]!;
    expect(isoDay(doc.issueDay)).toBe('2026-11-30');
    expect(showDay(doc.issueDay, 'en-US')).toBe('Nov 30, 2026');
    expect(dateOfDay(doc.issueDay).getDate()).toBe(30);
    expect(isoDay(doc.dueDay!)).toBe('2026-12-14');
  });

  it('the 29th, 30th and 31st: due dates land on the real calendar day, never rolled into a short month wrong', () => {
    process.env.TZ = 'America/New_York';
    const cases: [Date, string][] = [
      [new Date(2026, 0, 31), '2026-02-14'],
      [new Date(2028, 1, 29), '2028-03-14'],
      [new Date(2026, 3, 30), '2026-05-14'],
      [new Date(2026, 11, 31), '2027-01-14'],
    ];
    for (const [d, due] of cases) expect(isoDay(ops.newDoc(fresh(), 'INV', dayOf(d), 1).data.docs[0]!.dueDay!)).toBe(due);
  });

  it('midnight: an invoice due today is not overdue until 00:00 starts the next day', () => {
    process.env.TZ = 'Europe/London';
    const r = ops.newDoc(fresh(), 'INV', dayOf(new Date(2026, 9, 11)), 1);
    const doc = { ...r.data.docs[0]!, status: 'SENT' as const };
    const due = doc.dueDay!; // 25 Oct 2026, the night the clocks go back
    expect(overdue(doc, dayOf(new Date(2026, 9, 25, 23, 59, 59)))).toBe(false);
    expect(dayOf(new Date(2026, 9, 25, 23, 59, 59))).toBe(due);
    expect(dayOf(new Date(2026, 9, 26, 0, 0, 0))).toBe(due + 1);
    expect(overdue(doc, dayOf(new Date(2026, 9, 26, 0, 0, 0)))).toBe(true);
  });
});

describe('40x: a double tap on a create button makes one record', () => {
  beforeEach(_resetBursts);

  it('two taps 80 ms apart make one invoice; a tap after the burst makes the next', () => {
    let data = fresh();
    const make = () => {
      const r = ops.newDoc(data, 'INV', 20000, 1);
      data = r.data;
      return r.id;
    };
    const t0 = 1_000_000;
    const first = oncePerBurst('new:INV', make, t0);
    expect(first).toBe(data.docs[0].id);
    expect(oncePerBurst('new:INV', make, t0 + 80)).toBeNull();
    expect(oncePerBurst('new:INV', make, t0 + BURST_MS - 1)).toBeNull();
    expect(data.docs).toHaveLength(1);
    const second = oncePerBurst('new:INV', make, t0 + BURST_MS);
    expect(second).toBe(data.docs[1].id);
    expect(second).not.toBe(first);
    expect(data.docs.map(d => d.number)).toEqual(['INV-0001', 'INV-0002']);
  });

  it('each button has its own guard, so New client straight after New invoice still works', () => {
    expect(oncePerBurst('new:INV', () => 'inv', 5000)).toBe('inv');
    expect(oncePerBurst('new:CLIENTS', () => 'client', 5010)).toBe('client');
    expect(oncePerBurst('line:1', () => 'line', 5020)).toBe('line');
    expect(oncePerBurst('line:1', () => 'line', 5040)).toBeNull();
  });

  it('a phone clock set back does not lock the button', () => {
    expect(oncePerBurst('new:EST', () => 1, 10_000)).toBe(1);
    expect(oncePerBurst('new:EST', () => 2, 9_000)).toBe(2);
  });
});

describe('40y: client names are trimmed, never blank, and one per name', () => {
  it('spaces at the ends and runs of spaces are tidied on leaving', () => {
    const c = ops.newClient(fresh(), { name: '  Dana   Whitfield \t' });
    expect(ops.leaveClient(c.data, c.id).clients[0]!.name).toBe('Dana Whitfield');
  });

  it('a blank name with other details takes the email, then the phone, then the first address line', () => {
    const a = ops.newClient(fresh(), { name: '   ', email: ' dana@example.com ' });
    expect(ops.leaveClient(a.data, a.id).clients[0]!.name).toBe('dana@example.com');
    const b = ops.newClient(fresh(), { phone: '555 0100' });
    expect(ops.leaveClient(b.data, b.id).clients[0]!.name).toBe('555 0100');
    const c = ops.newClient(fresh(), { address: '  12 High St\nLeeds' });
    expect(ops.leaveClient(c.data, c.id).clients[0]!.name).toBe('12 High St');
    const d = ops.newClient(fresh(), { name: '  ' });
    expect(ops.leaveClient(d.data, d.id).clients).toHaveLength(0);
  });

  it('the same name in other capitals or spacing joins the earlier client, documents and details included', () => {
    const first = ops.newClient(fresh(), { name: 'Anna Plumbing', email: '' , phone: '555 0100' });
    const inv = ops.newDoc(first.data, 'INV', 20000, 1);
    const second = ops.newClient(inv.data, { name: ' anna   PLUMBING ', email: 'anna@example.com', phone: '999' });
    expect(ops.sameNameAs(second.data, second.id)?.id).toBe(first.id);
    const linked = ops.setClient(second.data, inv.id, second.id);
    const out = ops.leaveClient(linked, second.id);
    expect(out.clients).toHaveLength(1);
    expect(out.clients[0]).toEqual({ id: first.id, name: 'Anna Plumbing', email: 'anna@example.com', phone: '555 0100', address: '' });
    expect(out.docs[0]!.clientId).toBe(first.id);
  });

  it('different names are left alone', () => {
    const a = ops.newClient(fresh(), { name: 'Anna' });
    const b = ops.newClient(a.data, { name: 'Anna Plumbing' });
    expect(ops.sameNameAs(b.data, b.id)).toBeUndefined();
    expect(ops.leaveClient(b.data, b.id).clients).toHaveLength(2);
  });
});

describe('41: one damaged record is repaired or left out, the rest opens', () => {
  const good = () => {
    let d = fresh();
    const c = ops.newClient(d, { name: 'Dana' });
    const a = ops.newDoc(c.data, 'INV', 20400, 1);
    d = ops.setClient(ops.editItem(a.data, a.data.items[0]!.id, { description: 'Tiling', unitCents: 5000 }), a.id, c.id);
    const b = ops.newDoc(d, 'INV', 20401, 2);
    return JSON.parse(JSON.stringify(ops.editItem(b.data, b.data.items.find(i => i.docId === b.id)!.id, { description: 'Grout', unitCents: 700 })));
  };

  it('a clean file reads back exactly, with nothing counted as repaired', () => {
    const raw = good();
    expect(repairData(raw, 'USD', 20500)).toEqual({ data: raw, fixed: 0 });
  });

  it('an invoice with no number is left out; the other invoice, its line and the client stay', () => {
    const raw = good();
    raw.docs[0].number = null;
    const r = repairData(raw, 'USD', 20500)!;
    // The broken invoice, and its line that now points nowhere.
    expect(r.fixed).toBe(2);
    expect(r.data.docs.map((d: { number: string }) => d.number)).toEqual(['INV-0002']);
    expect(r.data.items.map(i => i.description)).toEqual(['Grout']);
    expect(r.data.clients[0]!.name).toBe('Dana');
  });

  it('bad fields are repaired with safe values and counted once per record', () => {
    const raw = good();
    Object.assign(raw.docs[0], { taxRate: 'lots', issueDay: 'yesterday', status: 'LOST', clientId: 99, currency: 7 });
    raw.items[1].unitCents = 1e30;
    raw.clients.push('not a client');
    const r = repairData(raw, 'USD', 20500)!;
    expect(r.fixed).toBe(3);
    const d = r.data.docs[0]!;
    expect(d).toMatchObject({ taxRate: 0, issueDay: 20500, status: 'DRAFT', clientId: null, currency: 'USD' });
    // Its due date (before the repaired date) moves up to it rather than sit before it.
    expect(d.dueDay).toBe(20500);
    expect(r.data.items[1]!.unitCents).toBe(0);
    expect(r.data.docs).toHaveLength(2);
    expect(r.data.clients).toHaveLength(1);
  });

  it('a repeated id keeps the first record only', () => {
    const raw = good();
    raw.docs[1].id = raw.docs[0].id;
    const r = repairData(raw, 'USD', 20500)!;
    expect(r.data.docs).toHaveLength(1);
    expect(r.fixed).toBeGreaterThanOrEqual(1);
  });

  it('something that is not Plainbill data at all is not guessed at', () => {
    expect(repairData({ hello: 1 }, 'USD', 20500)).toBeNull();
    expect(repairData([], 'USD', 20500)).toBeNull();
  });
});
