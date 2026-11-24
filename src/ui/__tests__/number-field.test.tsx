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
