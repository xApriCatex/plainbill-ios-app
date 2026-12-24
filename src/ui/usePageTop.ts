// Where a page stands when it is scrolled all the way up, for scrollTo. From iOS 26 on a page starts under its header, which is
// drawn over it (react-native-screens, screensExtendUnderOpaqueNavigationBar), so its top is minus the header's height: scrolled
// to 0, its first lines stay hidden under the header. Before iOS 26 the header has its own room and the top is 0.
// The ScrollView needs scrollToOverflowEnabled: without it React Native never goes above 0.
import { useHeaderHeight } from 'expo-router/react-navigation';
import { Platform } from 'react-native';

export function usePageTop(): number {
  const header = useHeaderHeight();
  return Platform.OS === 'ios' && parseInt(String(Platform.Version), 10) >= 26 ? -header : 0;
}
