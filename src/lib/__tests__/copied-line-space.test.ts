/// <reference types="jest" />
// The iPhone keyboard can leave a space after a picked line (robot runs 50414382296 and 50421443125): a copy drops it.
import { emptyBusiness, type Data } from '../model';
import { convertToInvoice, duplicate, editItem, newDoc } from '../ops';

it('an invoice made from an estimate, and a duplicate, carry the line without a space at its end', () => {
  const empty: Data = { business: emptyBusiness('USD'), clients: [], docs: [], items: [] };
  const made = newDoc(empty, 'EST', 20000);
  const item = made.data.items.find(i => i.docId === made.id)!;
  const data = editItem(made.data, item.id, { description: 'Rewire kitchen ', unitCents: 12500 });
  for (const copy of [convertToInvoice(data, made.id, 20001)!, duplicate(data, made.id, 20001)!])
    expect(copy.data.items.filter(i => i.docId === copy.id).map(i => i.description)).toEqual(['Rewire kitchen']);
});
