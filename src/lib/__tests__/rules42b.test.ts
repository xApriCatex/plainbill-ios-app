// APP-CHECKLIST 42s: every date the editor can save is one the file loader reads back unchanged. A save-then-reopen
// round trip (the saved JSON through the launch loader) must need no repair.
import { dayOf, emptyBusiness, MAX_DAY, MIN_DAY, type Data } from '../model';
import * as ops from '../ops';
import { repairData } from '../repair';

const today = dayOf(new Date(2026, 10, 6));

function invoice(): { data: Data; id: number } {
  return ops.newDoc({ business: { ...emptyBusiness('USD'), name: 'Acme' }, clients: [], docs: [], items: [] }, 'INV', today, 1);
}

/** What the next launch would change in the saved file: 0 when it reopens exactly as saved. */
const repairsOnReopen = (data: Data) => repairData(JSON.parse(JSON.stringify(data)), 'USD', today)!.fixed;

describe('42s: the editor saves only dates the app can read back', () => {
  it('moving the document to the last day the picker allows keeps the due date readable', () => {
    const { data, id } = invoice();
    const out = ops.setIssueDay(data, id, MAX_DAY);
    expect(out.docs[0]!.issueDay).toBe(MAX_DAY);
    expect(out.docs[0]!.dueDay).toBe(MAX_DAY);
    expect(repairsOnReopen(out)).toBe(0);
  });

  it('a due date added on the last day stops at that day', () => {
    const { data, id } = invoice();
    const moved = ops.setIssueDay(ops.editDoc(data, id, { dueDay: null }), id, MAX_DAY);
    const out = ops.editDoc(moved, id, { dueDay: ops.dueFrom(MAX_DAY, 14) });
    expect(out.docs[0]!.dueDay).toBe(MAX_DAY);
    expect(repairsOnReopen(out)).toBe(0);
  });

  it('a date outside what the loader reads is refused, not saved', () => {
    const { data, id } = invoice();
    expect(ops.setIssueDay(data, id, MAX_DAY + 1)).toBe(data);
    expect(ops.setIssueDay(data, id, MIN_DAY - 1)).toBe(data);
    expect(ops.setDueDay(data, id, MAX_DAY + 1)).toBe(data);
    expect(ops.editDoc(data, id, { dueDay: MAX_DAY + 30 })).toBe(data);
    expect(ops.setIssueDay(data, id, MIN_DAY).docs[0]!.issueDay).toBe(MIN_DAY);
  });

  it('a copy of an old document with a long time to pay keeps its due date readable', () => {
    const { data, id } = invoice();
    const old = ops.setDueDay(ops.setIssueDay(data, id, MIN_DAY), id, MAX_DAY - 10);
    const copy = ops.duplicate(old, id, today, 2)!;
    expect(copy.data.docs.find(d => d.id === copy.id)!.dueDay).toBe(MAX_DAY);
    expect(repairsOnReopen(copy.data)).toBe(0);
  });
});
