// Rule 43dc: the root has an error screen, and it claims nothing it does not know.
import { fireEvent, render, screen } from '@testing-library/react-native';

import { Crash } from '../Crash';

it('says the screen could not be shown, offers Try again, and promises nothing about saved work', async () => {
  const retry = jest.fn(() => Promise.resolve());
  await render(<Crash error={new Error('boom')} retry={retry} />);
  expect(screen.getByText(/could not show this screen/)).toBeTruthy();
  expect(screen.queryByText(/safe|saved|nothing was lost|boom/i)).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(retry).toHaveBeenCalledTimes(1);
});

it('is what the root layout hands to Expo Router', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'app', '_layout.tsx'), 'utf8') as string;
  expect(src).toMatch(/export \{ Crash as ErrorBoundary \} from '@\/ui\/Crash'/);
});
