// The first five minutes (1.2.0): looking at the PDF is free, nothing empty or nameless goes out by accident, a sent document
// says what to do next, and the rating prompt is asked for only on the back of a good send.
import { act, fireEvent, render } from '@testing-library/react-native';
import { Platform, ScrollView, StyleSheet } from 'react-native';

import Home from '@/app/index';
import Document from '@/app/doc/[id]';
import Preview from '@/app/preview/[id]';
import { clearInvalid, markInvalid } from '@/lib/invalid';
import { emptyBusiness, type Data } from '@/lib/model';
import { format } from '@/lib/money';
import { afterSend } from '@/lib/rate';
import { sentThisSession } from '@/lib/send';
import * as store from '@/lib/store';

import * as big from '../bigText';
import { DocMenu } from '../HeaderButtons';
import { handOver, takeSent } from '../useSendPdf';

let mockParams: Record<string, string> = {};
const mockRouter = { canGoBack: () => true, back: jest.fn(), replace: jest.fn(), push: jest.fn() };
/** The screens drawn now: another screen can come over them (blur) and go again (focus). */
const mockVisits = new Set<{ blur: () => void; focus: () => void }>();
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  useRouter: () => mockRouter,
  useFocusEffect: (run: () => void | (() => void)) =>
    jest.requireActual<typeof import('react')>('react').useEffect(() => {
      let undo = run();
      const visit = {
        blur: () => {
          undo?.();
          undo = undefined;
        },
        focus: () => {
          undo = run();
        },
      };
      mockVisits.add(visit);
      return () => {
        mockVisits.delete(visit);
        undo?.();
      };
    }, [run]),
}));
let mockHeader = 0;
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => mockHeader }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const mockFiles: Record<string, string> = {};
let mockSaveFails = false;
let mockUnread = false;
jest.mock('@/lib/storage', () => ({
  readText: async (n: string) => {
    if (mockUnread) throw new Error('locked');
    return mockFiles[n] ?? null;
  },
  writeText: async (n: string, t: string) => {
    if (mockSaveFails) throw new Error('full');
    mockFiles[n] = t;
  },
  readSecret: async () => null,
  writeSecret: async () => true,
  readAside: async () => [],
}));
jest.mock('@/lib/files', () => ({ logoSrc: () => null, logoDataUri: async () => null, clearOldShares: jest.fn(), clearOldLogos: jest.fn() }));

const mockPdf = jest.fn();
const mockShare = jest.fn();
jest.mock('@/lib/share', () => ({
  pdfFile: async (html: string) => mockPdf(html),
  shareFile: async () => mockShare(),
}));
jest.mock('@/lib/unlock', () => ({ isUnlimited: () => false, useUnlock: () => ({ unlimited: false }) }));
jest.mock('@/lib/rate', () => ({ everSent: jest.requireActual('@/lib/rate').everSent, afterSend: jest.fn() }));
jest.mock('../Page', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { Page: ({ uri, onFailed }: { uri: string; onFailed: () => void }) => <Text onPress={onFailed}>{`PAGE ${uri}`}</Text> };
});
const mockNotify = jest.fn();
const mockAskText = jest.fn();
const mockChoose = jest.fn();
jest.mock('../ask', () => ({
  notify: (...a: unknown[]) => mockNotify(...a),
  askText: (...a: unknown[]) => mockAskText(...a),
  choose: (...a: unknown[]) => mockChoose(...a),
}));

const asked = afterSend as unknown as jest.Mock;
const empty = (name = ''): Data => ({ business: { ...emptyBusiness(), name }, clients: [], docs: [], items: [] });
const docs = () => store.getState().data.docs;
const status = (id: number) => docs().find(d => d.id === id)!.status;
const settle = () => act(async () => void (await new Promise(r => setTimeout(r, 30))));

async function open(book: Data) {
  store._reset(book);
  await store.init();
}

const EIGHTY = format(8000, 'USD'); // as this computer's region writes it
const TAP = { description: 'Fix tap', unitCents: 8000 };
/** Marked by hand, from the More menu: nothing has left the phone. */
const marked = (s: 'SENT' | 'PAID') => {
  const id = store.createDoc('INV');
  store.setStatus(id, s);
  return docs().find(d => d.id === id)!.number;
};
/** A written document, which the next screen drawn shows. */
function write(kind: 'INV' | 'EST' = 'INV', line: typeof TAP | null = TAP) {
  const id = store.createDoc(kind);
  if (line) store.editItem(store.getState().data.items.find(i => i.docId === id)!.id, line);
  mockParams = { id: String(id), era: String(store.getState().era) };
  return id;
}

async function press(view: Awaited<ReturnType<typeof render>>, name: string) {
  await fireEvent.press(view.getByRole('button', { name }));
  await settle();
}

beforeEach(async () => {
  for (const k of Object.keys(mockFiles)) delete mockFiles[k];
  mockSaveFails = false;
  mockUnread = false;
  mockHeader = 0;
  takeSent(0, 0);
  sentThisSession.clear();
  await open(empty());
  for (const f of [mockPdf, mockShare, mockNotify, mockAskText, mockChoose, asked, mockRouter.back, mockRouter.replace, mockRouter.push]) f.mockReset();
  mockPdf.mockReturnValue('file:///a.pdf');
  mockShare.mockReturnValue(true);
  mockAskText.mockResolvedValue('Oak Lane');
});

describe('Preview', () => {
  it('shows the finished page without sending, counting or changing anything', async () => {
    const id = write();
    const before = store.getState().data;
    const view = await render(<Preview />);
    await settle();
    expect(view.getByText('PAGE file:///a.pdf')).toBeTruthy();
    expect(view.getByText(/Nothing is sent yet/)).toBeTruthy();
    expect(mockPdf.mock.calls[0][0]).toContain('Fix tap');
    expect(store.getState().data).toBe(before);
    expect(store.getState().sent).toEqual([]);
    expect(status(id)).toBe('DRAFT');
    expect(mockShare).not.toHaveBeenCalled();
    expect(asked).not.toHaveBeenCalled(); // looking is not a success: no rating prompt
  });

  it('is the very page that is then sent', async () => {
    await open(empty('Oak Lane'));
    write();
    const view = await render(<Preview />);
    await settle();
    await press(view, 'Send PDF');
    expect(mockShare).toHaveBeenCalledTimes(1);
    expect(mockPdf.mock.calls.at(-1)).toEqual(mockPdf.mock.calls[0]);
  });

  it('says when the name is missing, and is made again with it', async () => {
    write();
    const view = await render(<Preview />);
    await settle();
    await press(view, 'Your name is missing from it. Add it');
    expect(mockRouter.push).toHaveBeenCalledWith('/business');
    await view.unmount();
    store.editBusiness({ name: 'Oak Lane' });
    const again = await render(<Preview />);
    await settle();
    expect(again.queryByText(/Your name is missing/)).toBeNull();
    expect(mockPdf.mock.calls.at(-1)![0]).toContain('Oak Lane');
  });

  /** The page drawn is told by its address: with the name on it, or without. */
  const byName = () => mockPdf.mockImplementation((html: string) => `file:///${html.includes('Oak Lane') ? 'named' : 'nameless'}.pdf`);

  it('is made again with the name given at Send, when the share sheet is then closed', async () => {
    byName();
    mockShare.mockReturnValue(false);
    const id = write();
    const view = await render(<Preview />);
    await settle();
    expect(view.getByText('PAGE file:///nameless.pdf')).toBeTruthy();
    await press(view, 'Send PDF');
    expect(status(id)).toBe('DRAFT');
    expect(view.getByText('PAGE file:///named.pdf')).toBeTruthy();
    expect(view.queryByText(/Your name is missing/)).toBeNull();
  });

  it('is not made again behind an open share sheet, nor when nothing changed, nor once it is sent', async () => {
    byName();
    write();
    const view = await render(<Preview />);
    await settle();
    let close: (sent: boolean) => void = () => {};
    mockShare.mockImplementation(() => new Promise(r => (close = r)));
    await press(view, 'Send PDF');
    expect(mockPdf).toHaveBeenCalledTimes(2); // the page looked at, and the one in the share sheet
    await act(async () => close(false));
    await settle();
    expect(mockPdf).toHaveBeenCalledTimes(3); // now with the name
    await press(view, 'Send PDF');
    await act(async () => close(false));
    await settle();
    expect(mockPdf).toHaveBeenCalledTimes(4); // only the one sent: the page already shows all there is
    await press(view, 'Send PDF');
    await act(async () => close(true));
    await settle();
    expect(mockPdf).toHaveBeenCalledTimes(5);
  });

  it('is made again when something changed while another screen was over it, and only once back in front', async () => {
    byName();
    write();
    const view = await render(<Preview />);
    await settle();
    await act(async () => mockVisits.forEach(v => v.blur()));
    await act(async () => store.editBusiness({ name: 'Oak Lane' }));
    await settle();
    expect(mockPdf).toHaveBeenCalledTimes(1);
    await act(async () => mockVisits.forEach(v => v.focus()));
    await settle();
    expect(view.getByText('PAGE file:///named.pdf')).toBeTruthy();
  });

  it('a page the phone cannot draw says so, and can be made again', async () => {
    write();
    const view = await render(<Preview />);
    await settle();
    await fireEvent.press(view.getByText('PAGE file:///a.pdf'));
    expect(view.getByText('The phone could not show the PDF.')).toBeTruthy();
    expect(view.queryByText(/^PAGE/)).toBeNull();
    await press(view, 'Make it again');
    expect(view.getByText('PAGE file:///a.pdf')).toBeTruthy();
  });

  it('at the largest text its words scroll, and the page and Send PDF keep their place', async () => {
    write();
    mockPdf.mockImplementation(() => {
      throw new Error('x');
    });
    const view = await render(<Preview />);
    await settle();
    const scrolls = view.container.queryAll(n => n.type === 'RCTScrollView');
    const inside = (find: RegExp) => scrolls.findIndex(s => s.queryAll(n => n.type === 'Text' && find.test(String(n.children[0]))).length > 0);
    expect(inside(/^This is what your client gets/)).toBe(0);
    expect(inside(/^The PDF could not be made/)).toBe(1);
    expect(inside(/^Send PDF$/)).toBe(-1);
  });

  it('a page that could not be made says so in our words, and can be made again', async () => {
    write();
    mockPdf.mockImplementationOnce(() => {
      throw new Error('ERR_PRINT raw words');
    });
    const view = await render(<Preview />);
    await settle();
    expect(view.getByText(/The PDF could not be made/)).toBeTruthy();
    expect(view.queryByText(/ERR_PRINT/)).toBeNull();
    await press(view, 'Make it again');
    expect(view.getByText('PAGE file:///a.pdf')).toBeTruthy();
  });

  it('opens from the document, but not while a field is red', async () => {
    const id = write();
    const view = await render(<Document />);
    const red = {};
    markInvalid(id, red, 'tax', true);
    await press(view, 'Preview');
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(mockNotify).toHaveBeenCalledWith('Fix the fields marked in red first.');
    clearInvalid(red);
    await press(view, 'Preview');
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/preview/[id]', params: mockParams });
  });

  it('sent from here: back on the document, which shows it as sent and only then may ask for a rating', async () => {
    const id = write();
    const view = await render(<Preview />);
    await settle();
    await press(view, 'Send PDF');
    expect(status(id)).toBe('SENT');
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(asked).not.toHaveBeenCalled();
    await view.unmount();
    const doc = await render(<Document />);
    await settle();
    expect(doc.getByText(`Sent: ${EIGHTY}`)).toBeTruthy();
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('closing the share sheet stays here with nothing sent', async () => {
    const id = write();
    mockShare.mockReturnValue(false);
    const view = await render(<Preview />);
    await settle();
    await press(view, 'Send PDF');
    expect(status(id)).toBe('DRAFT');
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(takeSent(id, store.getState().era)).toBeNull();
  });

  it('a hand-over is used once, by its own document only', () => {
    handOver(4, 0, { result: 'sent' });
    expect(takeSent(5, 0)).toBeNull();
    expect(takeSent(4, 0)).toBeNull();
    handOver(4, 0, { result: 'sent' });
    expect(takeSent(4, 0)).toEqual({ result: 'sent' });
    expect(takeSent(4, 0)).toBeNull();
  });
});

describe('nothing empty or nameless goes out by accident', () => {
  it.each(['INV', 'EST'] as const)('an empty %s draft is stopped with what to do, and costs nothing', async kind => {
    const id = write(kind, null);
    const view = await render(<Document />);
    await press(view, 'Send PDF');
    expect(mockNotify).toHaveBeenCalledWith('The PDF was not sent', expect.stringMatching(/There is nothing on (INV|EST)-0001 yet/));
    expect(mockAskText).not.toHaveBeenCalled();
    expect(mockShare).not.toHaveBeenCalled();
    expect(status(id)).toBe('DRAFT');
    expect(store.getState().sent).toEqual([]);
  });

  it('the first send asks for the name, puts it on the PDF and keeps it', async () => {
    write();
    const view = await render(<Document />);
    await press(view, 'Send PDF');
    expect(mockAskText).toHaveBeenCalledTimes(1);
    expect(mockPdf.mock.calls[0][0]).toContain('Oak Lane');
    expect(JSON.parse(mockFiles['plainbill.json']).business.name).toBe('Oak Lane');
  });

  it.each(['INV', 'EST'] as const)('"Send without a name" sends an %s, and is not asked again', async kind => {
    mockAskText.mockResolvedValue('');
    const id = write(kind);
    const view = await render(<Document />);
    await press(view, 'Send PDF');
    expect(status(id)).toBe('SENT');
    expect(store.getState().data.business.name).toBe('');
    await press(view, 'Send PDF');
    expect(mockAskText).toHaveBeenCalledTimes(1);
    expect(mockShare).toHaveBeenCalledTimes(2);
  });

  it('Cancel sends nothing, and the button works again', async () => {
    mockAskText.mockResolvedValue(null);
    const id = write();
    const view = await render(<Document />);
    await press(view, 'Send PDF');
    expect(mockShare).not.toHaveBeenCalled();
    expect(status(id)).toBe('DRAFT');
    mockAskText.mockResolvedValue('Oak Lane');
    await press(view, 'Send PDF');
    expect(status(id)).toBe('SENT');
  });

  it('a document marked Sent or Paid by hand is not a PDF sent: the first real one still asks', async () => {
    marked('SENT');
    marked('PAID');
    write();
    const view = await render(<Document />);
    await press(view, 'Send PDF');
    expect(mockAskText).toHaveBeenCalledTimes(1);
    expect(mockPdf.mock.calls[0][0]).toContain('Oak Lane');
  });

  const before: Record<string, () => void | Promise<void>> = {
    'has a name': () => open(empty('Oak Lane')),
    'updates from 1.1.1, which kept only the count of PDFs sent': () => void (mockFiles['rate.json'] = '{"sends":1}'),
    'sent only an estimate, before the app was closed': () => void (mockFiles['rate.json'] = '{"sends":1,"asked":[1]}'),
    'has a count that cannot be read, which only a send can have written': () => void (mockFiles['rate.json'] = '{"sends'),
    'restored a book on a new phone, with a free send counted': () => void store.noteSend(marked('SENT')),
  };
  it.each(Object.keys(before))('someone who %s is never asked', async who => {
    await before[who]();
    write();
    const view = await render(<Document />);
    await press(view, 'Send PDF');
    expect(mockShare).toHaveBeenCalledTimes(1);
    expect(mockAskText).not.toHaveBeenCalled();
  });

  it('a new start on a phone that still counts the free sends of an earlier one is asked', async () => {
    store.noteSend('INV-0001'); // the keychain outlives the app; this INV-0001 is another one
    write();
    const view = await render(<Document />);
    await press(view, 'Send PDF');
    expect(mockAskText).toHaveBeenCalledTimes(1);
  });

  it('a double tap on Send opens one share sheet', async () => {
    write();
    const view = await render(<Document />);
    const send = view.getByRole('button', { name: 'Send PDF' });
    // Both taps land on the button as it was drawn before the first one, as on a slow phone.
    const tap = send.props.onClick as (e: object) => void;
    await act(async () => {
      tap({ stopPropagation: () => {} });
      tap({ stopPropagation: () => {} });
    });
    await settle();
    expect(mockAskText).toHaveBeenCalledTimes(1);
    expect(mockShare).toHaveBeenCalledTimes(1);
  });
});

describe('once it is sent', () => {
  it('the card says what went, and Mark paid is one tap', async () => {
    const id = write();
    store.setClient(id, store.createClient({ name: 'Mrs Patel' }));
    const view = await render(<Document />);
    expect(view.queryByRole('button', { name: 'Mark paid' })).toBeNull(); // a draft is not for paying
    await press(view, 'Send PDF');
    expect(view.getByText(`Sent: ${EIGHTY} for Mrs Patel`)).toBeTruthy();
    // What was sent stays what was sent, whatever is typed after.
    await act(async () => store.editItem(store.getState().data.items[0].id, { unitCents: 9000 }));
    expect(view.getByText(`Sent: ${EIGHTY} for Mrs Patel`)).toBeTruthy();
    await press(view, 'Mark paid');
    expect(status(id)).toBe('PAID');
    expect(view.queryByText(/^Sent: /)).toBeNull();
  });

  // From iOS 26 on the page starts under its header: scrolled to 0, "Sent: $80.00" stayed hidden there (robot run 51556897100).
  it.each([['27.2', -116], ['26.0', -116], ['18.6', 0]])('on iOS %s the page goes to its real top, where the card can be read', async (version, top) => {
    const phone = jest.spyOn(Platform as { Version: string }, 'Version', 'get').mockReturnValue(version);
    const to = (ScrollView.prototype as unknown as { scrollTo: jest.Mock }).scrollTo; // one for every test here
    to.mockClear();
    mockHeader = 116;
    write();
    store.editBusiness({ name: 'Oak Lane' });
    const view = await render(<Document />);
    await press(view, 'Send PDF');
    expect(view.getByText(`Sent: ${EIGHTY}`)).toBeTruthy();
    expect(to.mock.calls).toEqual([[{ y: top, animated: true }]]);
    // React Native goes above 0 only when it is told that it may.
    expect(view.container.queryAll(n => n.type === 'RCTScrollView')[0].props.scrollToOverflowEnabled).toBe(true);
    phone.mockRestore();
  });

  // On the phone a row beside the total whose buttons may grow takes the whole width of the bar: the total was gone (same run, and
  // 51576808747). React Native's own layout engine, run on the PC with these styles, gives the very places seen on the phone.
  it.each([[false, 'row', undefined, undefined], [true, 'column', 'wrap', 1]] as const)(
    'the total keeps its place in the bar with the two buttons (large text: %s)', async (large, bar, wrap, grow) => {
      const text = jest.spyOn(big, 'useBigText').mockReturnValue(large);
      write();
      const view = await render(<Document />);
      const buttons = view.getByRole('button', { name: 'Send PDF' }).parent!;
      const [inBar, inRow] = [buttons.parent!, buttons].map(n => StyleSheet.flatten(n.props.style));
      expect([inBar.position, inBar.flexDirection]).toEqual(['absolute', bar]);
      expect([inRow.flexDirection, inRow.flexWrap]).toEqual(['row', wrap]);
      const each = ['Preview', 'Send PDF'].map(name => StyleSheet.flatten(view.getByRole('button', { name }).props.style));
      expect(each.map(s => s.flexGrow ?? s.flex)).toEqual([grow, grow]);
      text.mockRestore();
    });

  it('Mark paid stops at a red field', async () => {
    const id = write();
    store.setStatus(id, 'SENT');
    const view = await render(<Document />);
    const red = {};
    markInvalid(id, red, 'tax', true);
    await press(view, 'Mark paid');
    clearInvalid(red);
    expect(status(id)).toBe('SENT');
    expect(mockNotify).toHaveBeenCalledWith('Fix the fields marked in red first.');
  });

  it('an estimate turns into an invoice from its card, once', async () => {
    const id = write('EST');
    const view = await render(<Document />);
    await press(view, 'Send PDF');
    expect(view.queryByRole('button', { name: 'Mark paid' })).toBeNull();
    await press(view, 'Turn into invoice');
    const made = docs().filter(d => d.fromEstimateId === id);
    expect(made).toHaveLength(1);
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: '/doc/[id]', params: { ...mockParams, id: String(made[0].id) } });
    expect(view.queryByRole('button', { name: 'Turn into invoice' })).toBeNull();
    await act(async () => store.setStatus(id, 'SENT')); // marked sent again from the More menu: its invoice is there already
    expect(view.queryByRole('button', { name: 'Turn into invoice' })).toBeNull();
  });

  it('while the saved book cannot be read, no total is claimed and no button is offered that would do nothing', async () => {
    store.setStatus(write(), 'SENT');
    await store.flush();
    const home = await render(<Home />);
    expect(home.getByText(/^Not marked paid yet: /)).toBeTruthy();
    await home.unmount();
    mockUnread = true;
    const data = store.getState().data;
    store._reset(data);
    await store.init();
    expect(store.getState().loadFailed).toBe(true);
    const locked = await render(<Home />);
    expect(locked.queryByText(/^Not marked paid yet: /)).toBeNull();
    await locked.unmount();
    const view = await render(<Document />);
    expect(view.getByRole('button', { name: 'Send PDF' })).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Mark paid' })).toBeNull();
  });

  it('the More menu still marks, with the same red check', async () => {
    const id = write();
    mockChoose.mockImplementation(async (options: string[]) => options.indexOf('Mark paid'));
    const view = await render(<DocMenu id={id} />);
    const red = {};
    markInvalid(id, red, 'tax', true);
    await press(view, 'More');
    clearInvalid(red);
    expect(status(id)).toBe('DRAFT');
    await press(view, 'More');
    expect(status(id)).toBe('PAID');
  });

  it('Home adds up what is not marked paid, for each currency, and counts what is overdue', async () => {
    await open(empty('Oak Lane'));
    const view = await render(<Home />);
    expect(view.queryByText(/Not marked paid yet/)).toBeNull();
    const today = store.getState().today;
    await act(async () => {
      const a = write();
      const b = write('INV', { description: 'Shelf', unitCents: 1250 });
      const pounds = write('INV', { description: 'Door', unitCents: 5000 });
      const paid = write('INV', { description: 'Lock', unitCents: 700 });
      write('INV', { description: 'A draft', unitCents: 99900 });
      const estimate = write('EST');
      store.setIssueDay(b, today - 60);
      store.setDueDay(b, today - 30);
      store.editDoc(pounds, { currency: 'GBP' });
      for (const id of [a, b, pounds, estimate]) store.setStatus(id, 'SENT');
      store.setStatus(paid, 'PAID');
    });
    expect(view.getByText(/^Not marked paid yet: /).props.children).toBe(`Not marked paid yet: ${format(5000, 'GBP')} + ${format(9250, 'USD')} (1 overdue)`);
  });
});

describe('the rating prompt belongs to a good send', () => {
  const lastAsk = () => asked.mock.calls.at(-1) as [boolean, () => boolean];

  it('asks after a good send, while the person is still on the sent document', async () => {
    const id = write();
    const view = await render(<Document />);
    await press(view, 'Send PDF');
    expect(asked).toHaveBeenCalledTimes(1);
    const [clean, still] = lastAsk();
    expect(clean).toBe(true);
    expect(still()).toBe(true);
    // Fault A and rule 41r: looked at again when the prompt is due.
    await act(async () => store.setStatus(id, 'DRAFT'));
    expect(still()).toBe(false);
    await act(async () => store.setStatus(id, 'SENT'));
    expect(still()).toBe(true);
    await view.unmount(); // closed, or another screen over it
    expect(still()).toBe(false);
  });

  it('fault A: leaving the page and coming straight back does not bring the old moment with it', async () => {
    write();
    const view = await render(<Document />);
    await press(view, 'Send PDF');
    const [, still] = lastAsk();
    expect(still()).toBe(true);
    await act(async () => mockVisits.forEach(v => v.blur()));
    expect(still()).toBe(false);
    await act(async () => mockVisits.forEach(v => v.focus()));
    expect(still()).toBe(false);
    expect(asked).toHaveBeenCalledTimes(1);
  });

  describe('and to the visit it was tapped in', () => {
    /** Send tapped, and the share sheet still open. Gives back what ends it with the PDF gone. */
    async function tap(view: Awaited<ReturnType<typeof render>>) {
      let go: (sent: boolean) => void = () => {};
      mockShare.mockImplementation(() => new Promise(r => (go = r)));
      await press(view, 'Send PDF');
      expect(mockShare).toHaveBeenCalledTimes(1);
      return async () => {
        await act(async () => go(true));
        await settle();
      };
    }
    const leave = () => act(async () => mockVisits.forEach(v => v.blur()));
    const comeBack = () => act(async () => mockVisits.forEach(v => v.focus()));
    /** Marked, its free send used and counted, and no more than that. */
    function wentQuietly(id: number) {
      expect(status(id)).toBe('SENT');
      expect(store.getState().sent).toHaveLength(1);
      expect(asked.mock.calls).toEqual([[false]]);
      expect(mockRouter.back).not.toHaveBeenCalled();
      expect(mockRouter.replace).not.toHaveBeenCalled();
      expect(mockRouter.push).not.toHaveBeenCalled();
      expect(takeSent(id, store.getState().era)).toBeNull();
    }

    it('from the document: whoever left and came back finds it sent, with no card and no prompt', async () => {
      const id = write();
      const view = await render(<Document />);
      const goes = await tap(view);
      await leave();
      await comeBack();
      await goes();
      expect(view.queryByText(/^Sent: /)).toBeNull();
      expect(view.getByRole('button', { name: 'Mark paid' })).toBeTruthy();
      wentQuietly(id);
    });

    it('from the preview: whoever left it is not taken anywhere, and the document claims nothing later', async () => {
      const id = write();
      const view = await render(<Preview />);
      await settle();
      const goes = await tap(view);
      await leave();
      await goes();
      await view.unmount();
      const doc = await render(<Document />);
      await settle();
      expect(doc.queryByText(/^Sent: /)).toBeNull();
      wentQuietly(id);
    });

    it.each([
      ['document', Document],
      ['preview', Preview],
    ])('from the %s, closed by then: sent and counted all the same', async (_, Screen) => {
      const id = write();
      const view = await render(<Screen />);
      await settle();
      const goes = await tap(view);
      await view.unmount();
      await goes();
      wentQuietly(id);
    });

    it('a PDF that went but could not be saved is still said, and not counted, as before', async () => {
      write();
      const view = await render(<Document />);
      const goes = await tap(view);
      await leave();
      mockSaveFails = true;
      await goes();
      expect(mockNotify).toHaveBeenCalledWith('Sent, but not saved', expect.any(String));
      expect(asked).not.toHaveBeenCalled();
    });
  });

  it('a save that starts failing after the send takes the moment away', async () => {
    write();
    const view = await render(<Document />);
    await press(view, 'Send PDF');
    const [, still] = lastAsk();
    mockSaveFails = true;
    await act(async () => {
      store.editBusiness({ phone: '1' });
      await store.flush();
    });
    expect(store.getState().saveFailed).toBe(true);
    expect(still()).toBe(false);
  });

  const spoil: Record<string, () => void> = {
    'the sheet was closed': () => mockShare.mockReturnValue(false),
    'the PDF could not be made': () =>
      mockPdf.mockImplementation(() => {
        throw new Error('x');
      }),
    'the phone could not save it before': () => {
      mockSaveFails = true;
    },
    'the phone could not save it after': () =>
      mockShare.mockImplementation(() => {
        mockSaveFails = true;
        return true;
      }),
    'the free limit was reached': () => {
      for (let k = 0; k < 3; k++) store.noteSend(`INV-9${k}`);
    },
  };
  it.each(Object.keys(spoil))('nothing is asked or celebrated when %s', async why => {
    write();
    const view = await render(<Document />);
    await act(async () => spoil[why]());
    await press(view, 'Send PDF');
    expect(asked).not.toHaveBeenCalled();
    expect(view.queryByText(/^Sent: /)).toBeNull();
  });

  it('fault C: a send that comes to nothing is sent, but earns no prompt', async () => {
    const id = write('INV', { description: 'Free visit', unitCents: 0 });
    const view = await render(<Document />);
    await press(view, 'Send PDF');
    expect(status(id)).toBe('SENT');
    expect(lastAsk()[0]).toBe(false);
  });

  it('opening the app, a sent invoice or the list never asks', async () => {
    store.setStatus(write(), 'SENT');
    await render(<Home />);
    await render(<Document />);
    await settle();
    expect(asked).not.toHaveBeenCalled();
  });
});
