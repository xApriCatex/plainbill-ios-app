// "Not marked paid yet" on the list (1.2.0) never adds up a figure a damaged file lost: a trader would be told a wrong sum.
import { act, render } from '@testing-library/react-native';

import Home from '@/app/index';
import { emptyBusiness, type Data } from '@/lib/model';
import { format } from '@/lib/money';
import * as store from '@/lib/store';

jest.mock('expo-router', () => ({ useRouter: () => ({}) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
const mockFiles: Record<string, string> = {};
jest.mock('@/lib/storage', () => ({
  readText: async (n: string) => mockFiles[n] ?? null,
  writeText: async (n: string, t: string) => void (mockFiles[n] = t),
  readSecret: async () => null,
  writeSecret: async () => true,
  readAside: async () => [],
}));
jest.mock('@/lib/files', () => ({ clearOldShares: jest.fn(), clearOldLogos: jest.fn() }));
jest.mock('@/lib/unlock', () => ({ useUnlock: () => ({ unlimited: false }) }));

const usd = (cents: number) => format(cents, 'USD');
const drop = (record: object, field: string) => void delete (record as Record<string, unknown>)[field];

/** Three sent invoices for 80, 120 and 50 dollars, the last one overdue, as the phone saves them. */
async function saved(): Promise<Data> {
  store._reset({ business: emptyBusiness('USD'), clients: [], docs: [], items: [] });
  const today = store.getState().today;
  for (const cents of [8000, 12000, 5000]) {
    const id = store.createDoc('INV');
    store.editItem(store.getState().data.items.find(i => i.docId === id)!.id, { description: 'Job', unitCents: cents });
    if (cents === 5000) {
      store.setIssueDay(id, today - 60);
      store.setDueDay(id, today - 30);
    }
    store.setStatus(id, 'SENT');
  }
  await store.flush();
  return JSON.parse(mockFiles['plainbill.json']);
}

/** Opens that book after [damage]; gives back what the list says, read again each time it is asked. */
async function says(damage: (book: Data) => void) {
  const book = await saved();
  damage(book);
  for (const k of Object.keys(mockFiles)) delete mockFiles[k];
  mockFiles['plainbill.json'] = JSON.stringify(book);
  store._reset();
  await store.init();
  expect(store.getState().loadFailed).toBe(false);
  const view = await render(<Home />);
  return () => String(view.getByText(/^Not marked paid yet: /).props.children);
}

it('adds up a whole book', async () => {
  expect((await says(() => {}))()).toBe(`Not marked paid yet: ${usd(25000)} (1 overdue)`);
});

it('gives no total while an amount in it is lost, names the invoice, and gives it again once the price is typed', async () => {
  const text = await says(b => drop(b.items[1], 'unitCents'));
  expect(text()).toBe('Not marked paid yet: 3 invoices (1 overdue). No total: a damaged file lost an amount on INV-0002.');
  await act(async () => store.editItem(store.getState().data.items[1].id, { unitCents: 12000 }));
  expect(text()).toBe(`Not marked paid yet: ${usd(25000)} (1 overdue)`);
});

it('says on how many when it is more than one, a lost quantity too', async () => {
  const text = await says(b => {
    drop(b.items[0], 'unitCents');
    drop(b.items[1], 'qtyMilli');
  });
  expect(text()).toBe('Not marked paid yet: 3 invoices (1 overdue). No total: a damaged file lost an amount on 2 of them.');
});

it('an amount lost on a paid invoice changes nothing here', async () => {
  const text = await says(b => {
    drop(b.items[0], 'unitCents');
    b.docs[0].status = 'PAID';
  });
  expect(text()).toBe(`Not marked paid yet: ${usd(17000)} (1 overdue)`);
});

// Last, because the store remembers from here on that something was lost.
it('says the total may be short when a tax rate or a whole record was lost, which no line shows', async () => {
  const text = await says(b => drop(b.docs[1], 'taxRate'));
  expect(text()).toBe(`Not marked paid yet: ${usd(25000)} (1 overdue). Damaged records may be missing from this.`);
});
