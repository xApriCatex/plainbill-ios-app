// The small parts under the first send (1.2.0): the name box, the page view, what counts as an empty draft, and the preview's
// own refusals.
import { act, render } from '@testing-library/react-native';
import { Alert } from 'react-native';

import Document from '@/app/doc/[id]';
import { emptyBusiness, nothingOn, type Data, type Doc, type Item } from '@/lib/model';
import { newDoc } from '@/lib/ops';
import { notReady, previewPdf, PREVIEW_MS } from '@/lib/send';
import * as store from '@/lib/store';

import { askText } from '../ask';
import { Page } from '../Page';

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: '1' }),
  useRouter: () => ({}),
  useFocusEffect: (run: () => void) => jest.requireActual<typeof import('react')>('react').useEffect(run, [run]),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/lib/storage', () => ({ readText: async () => null, writeText: async () => {}, readSecret: async () => null, writeSecret: async () => true }));
jest.mock('@/lib/files', () => ({ logoSrc: () => null, logoDataUri: async () => null }));
const mockPdf = jest.fn();
jest.mock('@/lib/share', () => ({ pdfFile: () => mockPdf() }));
jest.mock('@/lib/unlock', () => ({ isUnlimited: () => false }));
jest.mock('@/lib/rate', () => ({ afterSend: jest.fn() }));

const mockReload = jest.fn();
let mockPage: Record<string, unknown> = {};
jest.mock('@expo/dom-webview', () => ({
  DomWebView: ({ ref, ...props }: { ref: { current: unknown } }) => {
    mockPage = props;
    jest.requireActual<typeof import('react')>('react').useEffect(() => {
      ref.current = { reload: mockReload };
    });
    return null;
  },
}));

describe('askText: the phone’s own box', () => {
  type Buttons = { text: string; onPress: (typed?: string) => void }[];
  const ask = () => {
    const shown = jest.spyOn(Alert, 'prompt').mockImplementation(() => {});
    const answer = askText('What name?', 'On the PDF.', 'Add', 'Without');
    const tap = (label: string, typed?: string) => (shown.mock.calls.at(-1)![2] as Buttons).find(b => b.text === label)!.onPress(typed);
    return { shown, answer, tap };
  };
  it('gives back what was typed, trimmed', async () => {
    const { answer, tap } = ask();
    tap('Add', '  Oak Lane ');
    expect(await answer).toBe('Oak Lane');
  });
  it('Add with an empty box asks again instead of sending without a name', async () => {
    const { shown, answer, tap } = ask();
    tap('Add', '   ');
    expect(shown).toHaveBeenCalledTimes(2);
    tap('Add', 'Oak Lane');
    expect(await answer).toBe('Oak Lane');
  });
  it('tells "without" and Cancel apart', async () => {
    const first = ask();
    first.tap('Without', 'half typed');
    expect(await first.answer).toBe('');
    const second = ask();
    second.tap('Cancel');
    expect(await second.answer).toBeNull();
  });
});

it('the page is the finished file itself, drawn again if the phone took its memory back', async () => {
  await render(<Page uri="file:///cache/share/1/Invoice.pdf" />);
  expect(mockPage.source).toEqual({ uri: 'file:///cache/share/1/Invoice.pdf' });
  (mockPage.onContentProcessDidTerminate as () => void)();
  expect(mockReload).toHaveBeenCalledTimes(1);
});

describe('an empty draft', () => {
  const b = { ...emptyBusiness(), paymentNotes: 'Pay to 12-34-56 ' };
  const made = newDoc({ business: b, clients: [], docs: [], items: [] }, 'INV', 20400);
  const doc: Doc = made.data.docs[0];
  const line = (change: Partial<Item>): Item[] => [{ ...made.data.items[0], ...change }];
  it('is one with no words, no price and no notes of its own', () => {
    expect(nothingOn(doc, made.data.items, b)).toBe(true); // the payment details every new invoice starts with do not count
    expect(nothingOn({ ...doc, notes: '' }, [], b)).toBe(true);
  });
  it('is not one with a word, a price, a note, or a line a damaged file emptied', () => {
    expect(nothingOn(doc, line({ description: 'Fix tap' }), b)).toBe(false);
    expect(nothingOn(doc, line({ unitCents: 1 }), b)).toBe(false);
    expect(nothingOn({ ...doc, notes: 'Thanks' }, made.data.items, b)).toBe(false);
    expect(nothingOn(doc, line({ review: true }), b)).toBe(false);
    expect(nothingOn(doc, [...made.data.items, { ...line({ description: 'Other' })[0], id: 99, docId: 77 }], b)).toBe(true);
  });
  it('already issued, it can still be sent again as before', () => {
    store._reset({ ...made.data, docs: [{ ...doc, status: 'SENT' }] });
    expect(notReady(doc.id)).toBeNull();
    store._reset(made.data);
    expect(notReady(doc.id)).toMatch(/nothing on INV-0001/);
  });
});

describe('the preview refuses what it cannot show', () => {
  const book: Data = newDoc({ business: emptyBusiness(), clients: [], docs: [], items: [] }, 'INV', 20400).data;
  const id = book.docs[0].id;
  beforeEach(() => {
    mockPdf.mockReset().mockResolvedValue('file:///a.pdf');
    store._reset(book);
  });
  it('another book, or a document that is gone', async () => {
    expect(await previewPdf(id, 1)).toEqual({ message: 'This document is gone.' });
    expect(await previewPdf(id + 50, 0)).toEqual({ message: 'This document is gone.' });
    expect(await previewPdf(id, 0)).toEqual({ uri: 'file:///a.pdf' });
  });
  it('a phone that never finishes the page: said after a while, never an endless wheel', async () => {
    jest.useFakeTimers();
    try {
      mockPdf.mockReturnValue(new Promise(() => {}));
      const made = previewPdf(id, 0);
      await jest.advanceTimersByTimeAsync(PREVIEW_MS + 10);
      expect(await made).toEqual({ message: expect.stringMatching(/^The PDF could not be made\./) });
    } finally {
      jest.useRealTimers();
    }
  });
});

it('scrolling the document puts the keyboard away, so Preview and Send PDF can be reached', async () => {
  store._reset(newDoc({ business: emptyBusiness(), clients: [], docs: [], items: [] }, 'INV', 20400).data);
  const view = await render(<Document />);
  await act(async () => {});
  expect(view.container.queryAll(n => n.props.keyboardDismissMode === 'on-drag')).toHaveLength(1);
});
