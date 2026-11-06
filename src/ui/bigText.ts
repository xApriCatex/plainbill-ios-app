import { Platform, useWindowDimensions } from 'react-native';

/**
 * True at the larger accessibility text sizes. Rows then stack instead of sitting side by side, and names, numbers
 * and contact lines wrap instead of being cut off with "…" (Apple HIG, Dynamic Type). The web preview turns it on
 * with localStorage "pb.bigtext" = "1" for the big-text check.
 */
export function useBigText(): boolean {
  const { fontScale } = useWindowDimensions();
  if (fontScale >= 1.3) return true;
  if (Platform.OS !== 'web') return false;
  try {
    return globalThis.localStorage?.getItem('pb.bigtext') === '1';
  } catch {
    return false;
  }
}
