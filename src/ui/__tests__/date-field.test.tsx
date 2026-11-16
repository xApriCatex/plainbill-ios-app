// Rule 42v: the date limits (42s, 1900-2200, the same days the loader keeps) live in two files, one for the phone's
// picker and one for the browser preview's date box. Each has a test of its own here, so breaking either one fails.
import { render } from '@testing-library/react-native';

import { dateOfDay, isoDay, MAX_DAY, MIN_DAY } from '@/lib/model';

jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');

// The test runner plays an iPhone, so the browser file is named in full.
const { DateField: PhoneField } = jest.requireActual('../DateField.native') as typeof import('../DateField.native');
const { DateField: WebField } = jest.requireActual('../DateField.tsx') as typeof import('../DateField');

type Node = { type: string; props: Record<string, any>; queryAll: (f: (n: Node) => boolean) => Node[] };
/** The one host element of this type that was drawn. */
const only = (root: unknown, type: string): Node => {
  const found = (root as Node).queryAll(n => n.type === type);
  expect(found).toHaveLength(1);
  return found[0];
};

const DAY = Date.UTC(2026, 10, 16) / 86_400_000;
const DUE_MIN = DAY + 3;

describe('42v: each platform keeps the dates the loader keeps', () => {
  it('phone picker: offers 1900 to 2200 (or from the given earliest day), and refuses a date outside them', async () => {
    const seen: number[] = [];
    const r = await render(<PhoneField label="Date" day={DAY} onDay={d => seen.push(d)} />);
    const p = only(r.container, 'DateTimePicker').props;
    expect(p.minimumDate).toEqual(dateOfDay(MIN_DAY));
    expect(p.maximumDate).toEqual(dateOfDay(MAX_DAY));
    for (const d of [MIN_DAY - 1, MAX_DAY + 1, MIN_DAY, MAX_DAY]) p.onChange({ type: 'set' }, dateOfDay(d));
    p.onChange({ type: 'dismissed' }, dateOfDay(DAY));
    expect(seen).toEqual([MIN_DAY, MAX_DAY]);

    const due: number[] = [];
    const r2 = await render(<PhoneField label="Due" day={DUE_MIN} min={DUE_MIN} onDay={d => due.push(d)} />);
    const q = only(r2.container, 'DateTimePicker').props;
    expect(q.minimumDate).toEqual(dateOfDay(DUE_MIN));
    q.onChange({ type: 'set' }, dateOfDay(DUE_MIN - 1));
    expect(due).toEqual([]);
  });

  it('browser preview: the date box runs 1900 to 2200 (or from the given earliest day), and ignores a typed date outside them', async () => {
    const seen: number[] = [];
    const r = await render(<WebField label="Date" day={DAY} onDay={d => seen.push(d)} />);
    const input = only(r.container, 'input').props;
    expect(input.min).toBe(isoDay(MIN_DAY));
    expect(input.max).toBe(isoDay(MAX_DAY));
    for (const d of [MIN_DAY - 1, MAX_DAY + 1, MIN_DAY, MAX_DAY]) input.onChange({ target: { value: isoDay(d) } });
    input.onChange({ target: { value: '' } });
    expect(seen).toEqual([MIN_DAY, MAX_DAY]);

    const due: number[] = [];
    const r2 = await render(<WebField label="Due" day={DUE_MIN} min={DUE_MIN} onDay={d => due.push(d)} />);
    const box = only(r2.container, 'input').props;
    expect(box.min).toBe(isoDay(DUE_MIN));
    box.onChange({ target: { value: isoDay(DUE_MIN - 1) } });
    expect(due).toEqual([]);
  });
});
