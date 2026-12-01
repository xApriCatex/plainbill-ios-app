// The "NOT being saved" warning is spoken to VoiceOver when it appears (rule 41l): iOS has no live regions.
import { act, render } from '@testing-library/react-native';
import { AccessibilityInfo, Platform } from 'react-native';

import { LOCKED, NOT_SAVING, SaveNote } from '../SaveNote';

type Flags = { saveFailed: boolean; loadFailed: boolean };
const mockStore = { flags: { saveFailed: false, loadFailed: false } as Flags, subs: new Set<() => void>() };
jest.mock('@/lib/store', () => {
  const { useSyncExternalStore } = jest.requireActual('react');
  return {
    retrySave: () => Promise.resolve(),
    useStore: (pick: (s: Flags) => unknown) => useSyncExternalStore(
      (f: () => void) => { mockStore.subs.add(f); return () => mockStore.subs.delete(f); }, () => pick(mockStore.flags)),
  };
});
const set = (f: Partial<Flags>) => act(async () => { mockStore.flags = { ...mockStore.flags, ...f }; mockStore.subs.forEach(s => s()); });

beforeEach(() => { Platform.OS = 'ios'; });
afterEach(() => jest.restoreAllMocks());

it('speaks each warning once when it appears, even with two editing screens stacked, and again after a recovery', async () => {
  const say = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  await render(<><SaveNote ok="Saved" /><SaveNote ok="Saved" /></>);
  expect(say).not.toHaveBeenCalled();
  await set({ saveFailed: true });
  expect(say).toHaveBeenCalledTimes(1);
  expect(say).toHaveBeenLastCalledWith(NOT_SAVING);
  await set({ saveFailed: false });
  await set({ saveFailed: true });
  expect(say).toHaveBeenCalledTimes(2);
  await set({ loadFailed: true });
  expect(say).toHaveBeenCalledTimes(2);
  await set({ saveFailed: false });
  expect(say).toHaveBeenLastCalledWith(LOCKED);
  expect(say).toHaveBeenCalledTimes(3);
});
