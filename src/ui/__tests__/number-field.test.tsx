// QA sweep 2026-11-24, H9: a number put in from elsewhere (a suggested price) clears an earlier "Not an amount", so
// the screen's send block goes with it.
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { parseCents, plainCents } from '@/lib/money';

import { NumberField } from '../Field';

function Price({ value, bads }: { value: number; bads: boolean[] }) {
  return (
    <NumberField
      label="Price"
      value={value}
      show={plainCents}
      parse={s => parseCents(s, '.')}
      onValue={() => {}}
      onBad={b => bads.push(b)}
      bad="Not an amount"
    />
  );
}

it('a suggested price replaces a wrong entry and clears its error', async () => {
  const bads: boolean[] = [];
  const view = await render(<Price value={0} bads={bads} />);
  const input = screen.getByLabelText('Price');
  expect(input.props.placeholder).toBe('0 if blank');
  await act(async () => {
    fireEvent(input, 'focus');
    fireEvent.changeText(input, '1.234');
  });
  expect(screen.queryByText('Not an amount')).not.toBeNull();
  await act(async () => {
    view.rerender(<Price value={2500} bads={bads} />);
  });
  expect(screen.queryByText('Not an amount')).toBeNull();
  expect(bads[bads.length - 1]).toBe(false);
  expect(screen.getByLabelText('Price').props.value).toBe(plainCents(2500));
});

// Round 2 (outside re-read): an emptied box never settles a lost price, and a picked suggestion clears a wrong entry
// even when its price is the one already stored.
it('emptying a marked price box does not hand on a zero nobody typed', async () => {
  const got: number[] = [];
  await render(
    <NumberField label="Price" value={0} show={plainCents} parse={s => parseCents(s, '.')} onValue={n => got.push(n)} always bad="Not an amount" />,
  );
  const input = screen.getByLabelText('Price');
  await act(async () => {
    fireEvent(input, 'focus');
    fireEvent.changeText(input, 'x');
    fireEvent.changeText(input, '');
  });
  expect(input.props.placeholder).toBe('Enter a value');
  expect(got).toEqual([]);
  await act(async () => {
    fireEvent.changeText(input, '0');
  });
  expect(got).toEqual([0]);
});

it('a suggestion with the same price as stored still replaces a wrong entry', async () => {
  const bads: boolean[] = [];
  const field = (reset: number) => (
    <NumberField label="Price" value={2500} show={plainCents} parse={s => parseCents(s, '.')} onValue={() => {}} onBad={b => bads.push(b)} bad="Not an amount" reset={reset} />
  );
  const view = await render(field(0));
  const input = screen.getByLabelText('Price');
  await act(async () => {
    fireEvent(input, 'focus');
    fireEvent.changeText(input, '25/');
  });
  expect(screen.queryByText('Not an amount')).not.toBeNull();
  await act(async () => {
    view.rerender(field(1));
  });
  expect(screen.queryByText('Not an amount')).toBeNull();
  expect(bads[bads.length - 1]).toBe(false);
});
