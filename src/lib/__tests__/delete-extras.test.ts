/// <reference types="jest" />
// Delete-one on documents that hold everything a document can hold (APP-CHECKLIST 43ap): several lines, a client,
// notes, a status, and the estimate an invoice was made from. Deleting one leaves every neighbour whole (its lines,
// client, notes, numbers), clears only the link that pointed at the deleted one, and leaves no line of its own behind.
// Plainbill has no delete-all (41u n/a), so only delete-one is tested.
import { dayOf, emptyBusiness, type Data } from '../model';
import * as ops from '../ops';

const today = dayOf(new Date(2026, 10, 18));

function fullBook() {
  let d: Data = { business: { ...emptyBusiness('GBP'), name: 'Bright Sparks Electrical' }, clients: [], docs: [], items: [] };
  const c1 = ops.newClient(d, { name: 'Mrs Patel' }); d = c1.data;
  const c2 = ops.newClient(d, { name: 'Mr Okafor' }); d = c2.data;
  const make = (kind: 'INV' | 'EST', client: number, lines: [string, number, number][], notes: string) => {
    const n = ops.newDoc(d, kind, today); d = n.data;
    d = ops.setClient(d, n.id, client);
    d = ops.editDoc(d, n.id, { notes });
    for (const [description, qtyMilli, unitCents] of lines) { const it = ops.addItem(d, n.id, { description, qtyMilli, unitCents }); d = it.data; }
    return n.id;
  };
  const inv1 = make('INV', c1.id, [['Rewire kitchen', 2000, 12500], ['Socket', 3000, 900]], 'Quillfern by transfer');
  const est = make('EST', c2.id, [['Fuse box', 1000, 45000], ['Testing', 1000, 6000], ['Callout', 1000, 4000]], 'Valid 30 days');
  const conv = ops.convertToInvoice(d, est, today)!; d = conv.data;
  const inv3 = make('INV', c2.id, [['Garden lights', 4000, 2500]], 'Thank you');
  d = ops.setStatus(d, inv1, 'SENT');
  return { d, inv1, est, inv2: conv.id, inv3 };
}

const docOf = (d: Data, id: number) => d.docs.find(x => x.id === id);
const linesOf = (d: Data, id: number) => d.items.filter(i => i.docId === id);

test('the estimate deleted: the invoice made from it keeps its own lines and only loses the link', () => {
  const { d, inv1, est, inv2, inv3 } = fullBook();
  // A new document starts with one blank line, so the estimate holds 4 and the invoice copied from it 4.
  expect(linesOf(d, est)).toHaveLength(4);
  expect(linesOf(d, inv2)).toHaveLength(4);
  const out = ops.deleteDocIfStill(d, est, docOf(d, est)!.status);
  expect(docOf(out, est)).toBeUndefined();
  expect(linesOf(out, est)).toEqual([]);
  expect(docOf(out, inv2)).toEqual({ ...docOf(d, inv2), fromEstimateId: null });
  for (const keep of [inv1, inv2, inv3]) expect(linesOf(out, keep)).toEqual(linesOf(d, keep));
  for (const keep of [inv1, inv3]) expect(docOf(out, keep)).toEqual(docOf(d, keep));
  expect(out.clients).toEqual(d.clients);
  expect(out.business).toEqual(d.business);
  expect(out.items).toHaveLength(d.items.length - 4);
});

test('a sent invoice in the middle deleted: both neighbours keep every field and line, its lines are gone', () => {
  const { d, inv1, est, inv2, inv3 } = fullBook();
  const out = ops.deleteDocIfStill(d, inv1, 'SENT');
  expect(docOf(out, inv1)).toBeUndefined();
  expect(linesOf(out, inv1)).toEqual([]);
  for (const keep of [est, inv2, inv3]) {
    expect(docOf(out, keep)).toEqual(docOf(d, keep));
    expect(linesOf(out, keep)).toEqual(linesOf(d, keep));
  }
  expect(out.clients).toEqual(d.clients); // Mrs Patel stays a client even with no document left
});

test('a delete answered for a status that has changed since deletes nothing at all', () => {
  const { d, inv3 } = fullBook();
  expect(ops.deleteDocIfStill(d, inv3, 'PAID')).toBe(d);
});
