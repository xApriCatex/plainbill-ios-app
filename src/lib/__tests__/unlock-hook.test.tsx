/// <reference types="jest" />
// The Unlimited screen reads the purchase state through useUnlock: it must hear every change, and stop hearing once
// the screen is gone (Stryker survivors in unlock.native.ts, B3).
import { act, renderHook } from '@testing-library/react-native';

import * as u from '../unlock.native';

jest.mock('../storage', () => ({
  readText: async () => null,
  writeText: async () => undefined,
  readSecret: async () => null,
  writeSecret: async () => true,
}));
jest.mock(
  'expo-iap',
  () => ({
    ErrorCode: { UserCancelled: 'user-cancelled' },
    initConnection: async () => true,
    getAvailablePurchases: async () => [{ productId: 'app.plainbill.unlimited' }],
    finishTransaction: async () => undefined,
    restorePurchases: async () => undefined,
    fetchProducts: async () => [{ id: 'app.plainbill.unlimited', displayPrice: '$4.99' }],
    requestPurchase: async () => undefined,
    purchaseUpdatedListener: () => undefined,
    purchaseErrorListener: () => undefined,
  }),
  { virtual: true },
);

it('the screen is told about every change, and stops being told once it is gone', async () => {
  let renders = 0;
  const h = await renderHook(() => {
    renders++;
    return u.useUnlock();
  });
  expect(h.result.current).toMatchObject({ unlimited: false, status: 'checking', product: 'loading' });
  await act(async () => {
    await u.startUnlock();
  });
  expect(h.result.current).toMatchObject({ unlimited: true, status: 'owned', price: '$4.99', product: 'ready' });
  await h.unmount();
  const before = renders;
  await act(async () => {
    u.clearError();
  });
  expect(renders).toBe(before);
});
