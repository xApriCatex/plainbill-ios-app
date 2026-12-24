import { fireEvent, render } from '@testing-library/react-native';

import Home from '@/app/index';
import Business from '@/app/business';
import Document from '@/app/doc/[id]';
import Client from '@/app/client/[id]';
import Pick from '@/app/pick/[id]';
import Preview from '@/app/preview/[id]';
import Unlock from '@/app/unlock';
import { emptyBusiness } from '@/lib/model';
import { newClient, newDoc } from '@/lib/ops';
import { canSend, FREE_PER_MONTH, monthOf } from '@/lib/sends';
import type { State } from '@/lib/store';

import { NOT_SAVING } from '../SaveNote';
import { ClientDelete, DocMenu } from '../HeaderButtons';

const empty = { business: emptyBusiness(), clients: [], docs: [], items: [] };
const client = newClient(empty);
const invoice = newDoc(client.data, 'INV', 20400);
const now = { ready: true, data: empty, today: 20400, month: '2026-11', sent: [], repaired: 0, olderCopy: false, era: 0 };
let mockState: State;
let mockParams: { id: string; limit?: string };
let mockUnlimited = false;
const mockDeleteDoc = jest.fn();
const mockDeleteClient = jest.fn();
const mockConfirm = jest.fn();
const mockSetClient = jest.fn();
const mockEditClient = jest.fn();
const mockLeaveClient = jest.fn();

jest.mock('expo-router', () => ({
  useFocusEffect: (run: () => void) => jest.requireActual<typeof import('react')>('react').useEffect(run, [run]),
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ canGoBack: () => true, back: jest.fn(), replace: jest.fn(), push: jest.fn() }),
}));
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('../Page', () => ({ Page: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/lib/store', () => ({
  useStore: (pick: (s: State) => unknown) => pick(mockState),
  getState: () => mockState,
  within: (work: Promise<unknown>) => work,
  lostRecords: () => 0,
  damagedRecords: () => 0,
  leaveClient: (...args: unknown[]) => mockLeaveClient(...args),
  setClient: (...args: unknown[]) => mockSetClient(...args),
  editClient: (...args: unknown[]) => mockEditClient(...args),
  deleteDoc: (...args: unknown[]) => mockDeleteDoc(...args),
  deleteClient: (...args: unknown[]) => mockDeleteClient(...args),
}));
jest.mock('@/lib/unlock', () => ({
  useUnlock: () => ({ unlimited: mockUnlimited, price: '$4.99', product: 'ready' }),
  loadPrice: jest.fn(),
  clearError: jest.fn(),
}));
jest.mock('@/lib/files', () => ({ logoSrc: () => null, logoDataUri: async () => null }));
jest.mock('@/lib/share', () => ({ pdfFile: async () => 'file:///invoice.pdf' }));
jest.mock('../ask', () => ({
  choose: async (options: string[]) => options.indexOf('Delete'),
  confirm: () => mockConfirm(),
  notify: jest.fn(),
}));

const routes = [
  ['empty home', Home, empty, -1],
  ['populated home', Home, invoice.data, -1],
  ['business', Business, invoice.data, -1],
  ['document', Document, invoice.data, invoice.id],
  ['missing document', Document, empty, -1],
  ['client', Client, invoice.data, client.id],
  ['missing client', Client, empty, -1],
  ['client picker', Pick, invoice.data, invoice.id],
  ['missing picker document', Pick, empty, -1],
  ['preview', Preview, invoice.data, invoice.id],
  ['missing preview document', Preview, empty, -1],
  ['paywall', Unlock, invoice.data, -1],
  ['unlocked paywall', Unlock, invoice.data, -1],
] as const;

const blocked = [
  { saveFailed: true },
  { loadFailed: true },
  { saveWaiting: true },
  { allowanceUnread: true },
  { cleanupFailed: true },
  { loadFailed: true, saveFailed: true },
];

it.each(routes)('43bm: %s renders the shared warning in every blocked state', async (name, Screen, data, id) => {
  mockParams = { id: String(id) };
  mockUnlimited = name === 'unlocked paywall';
  for (const flags of blocked) {
    mockState = { ...now, data, saveFailed: false, saveWaiting: false, allowanceUnread: false, cleanupFailed: false, loadFailed: false, ...flags };
    const view = await render(<Screen />);
    expect(view.getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
    if ('saveFailed' in flags && flags.saveFailed) expect(view.getByText(NOT_SAVING)).toBeTruthy();
    await view.unmount();
  }
});

it.each([
  [Document, 'This document is gone.'],
  [Client, 'This client is gone.'],
  [Pick, 'This document is gone.'],
  [Preview, 'This document is gone.'],
] as const)('43bs: %p labels a record gone only after loading', async (Screen, gone) => {
  mockParams = { id: '-1' };
  mockState = { ...now, ready: false, saveFailed: false, saveWaiting: false, allowanceUnread: false, cleanupFailed: false, loadFailed: false };
  const view = await render(<Screen />);
  expect(view.queryByText(gone)).toBeNull();
  mockState = { ...mockState, ready: true };
  await view.rerender(<Screen />);
  expect(view.getByText(gone)).toBeTruthy();
  expect(view.getByRole('button', { name: /back/i })).toBeTruthy();
});

it.each([
  [Client, client.id, 'This client is gone.'],
  [Pick, invoice.id, 'This document is gone.'],
  [Preview, invoice.id, 'This document is gone.'],
] as const)('43dp: %p cannot edit a record with the same id after a restore', async (Screen, id, gone) => {
  mockParams = { id: String(id) };
  mockState = { ...now, data: invoice.data, saveFailed: false, saveWaiting: false, allowanceUnread: false, cleanupFailed: false, loadFailed: false };
  const view = await render(<Screen />);
  mockState = { ...mockState, era: 1 };
  await view.rerender(<Screen />);
  expect(view.queryByText(gone)).toBeTruthy();
});

it('43dp: a tap or a key that lands after a restore, before the screen redraws, changes nothing', async () => {
  const start = { ...now, data: invoice.data, saveFailed: false, saveWaiting: false, allowanceUnread: false, cleanupFailed: false, loadFailed: false };
  mockParams = { id: String(invoice.id) };
  mockState = start;
  const picker = await render(<Pick />);
  mockState = { ...start, era: 1 };
  await fireEvent.press(picker.getByRole('button', { name: 'No client' }));
  expect(mockSetClient).not.toHaveBeenCalled();
  await picker.unmount();

  mockParams = { id: String(client.id) };
  mockState = start;
  const screen = await render(<Client />);
  mockState = { ...start, era: 1 };
  mockEditClient.mockClear();
  await fireEvent.changeText(screen.getByLabelText(/name/i), 'Typed late');
  expect(mockEditClient).not.toHaveBeenCalled();
  mockLeaveClient.mockClear();
  await screen.unmount();
  expect(mockLeaveClient).not.toHaveBeenCalled();
});

it.each([
  [DocMenu, 'More', invoice.id, mockDeleteDoc],
  [ClientDelete, 'Delete client', client.id, mockDeleteClient],
] as const)('43dm: %p cannot delete from a replacement book after confirmation', async (Button, label, id, action) => {
  let approve!: (yes: boolean) => void;
  let confirmShown!: () => void;
  const shown = new Promise<void>(r => (confirmShown = r));
  mockConfirm.mockImplementationOnce(() => {
    confirmShown();
    return new Promise<boolean>(r => (approve = r));
  });
  mockDeleteDoc.mockReturnValue(true);
  mockState = { ...now, data: invoice.data, saveFailed: false, saveWaiting: false, allowanceUnread: false, cleanupFailed: false, loadFailed: false };
  const view = await render(<Button id={id} />);
  const press = fireEvent.press(view.getByRole('button', { name: label }));
  await shown;
  mockState = { ...mockState, era: 1 };
  approve(true);
  await press;
  expect(action).not.toHaveBeenCalled();
});

it('43bi/43bk: the rendered paywall follows the invoice allowance and clears its old warning on unlock', async () => {
  const nowDate = new Date();
  const sent = Array.from({ length: FREE_PER_MONTH }, (_, n) => `${monthOf(nowDate)}:INV-${n + 1}`);
  mockParams = { id: '-1', limit: '1' };
  mockUnlimited = false;
  mockState = { ...now, sent, saveFailed: false, saveWaiting: false, allowanceUnread: false, cleanupFailed: false, loadFailed: false };
  const view = await render(<Unlock />);
  expect(view.getByText(/free invoices are used/i)).toBeTruthy();
  expect(view.getByText(/send as many invoices as you like/i)).toBeTruthy();
  expect(canSend(sent, false, nowDate, 'INV-new')).toBe(false);
  expect(canSend(sent, true, nowDate, 'INV-new')).toBe(true);
  expect(canSend(sent, false, nowDate, 'INV-1')).toBe(true);
  mockUnlimited = true;
  await view.rerender(<Unlock />);
  expect(view.queryByText(/free invoices are used/i)).toBeNull();
});
