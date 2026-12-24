import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';

import { openedIn, title } from '@/lib/model';
import { init, useStore } from '@/lib/store';
import { startUnlock } from '@/lib/unlock';
import { ClientDelete, DocMenu, HomeButtons } from '@/ui/HeaderButtons';
import { useColors } from '@/ui/theme';

// Rule 43dc: a screen that fails to draw shows a plain could-not-show screen with Try again.
export { Crash as ErrorBoundary } from '@/ui/Crash';

SplashScreen.preventAutoHideAsync().catch(() => {});

const idOf = (params: unknown) => Number((params as { id?: string } | undefined)?.id);

export default function Layout() {
  const scheme = useColorScheme();
  const c = useColors();
  const ready = useStore(s => s.ready);
  // Subscribed so the header buttons appear and disappear with the records (a restore or a delete).
  const docs = useStore(s => s.data.docs);
  const clients = useStore(s => s.data.clients);
  const era = useStore(s => s.era);

  useEffect(() => {
    init().catch(() => {});
    void startUnlock();
  }, []);

  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {});
  }, [ready]);

  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const theme = { ...base, colors: { ...base.colors, background: c.bg, card: c.bg, text: c.text, primary: c.text, border: c.line } };

  return (
    <ThemeProvider value={theme}>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerShadowVisible: false, headerBackButtonDisplayMode: 'minimal' }}>
        <Stack.Screen name="index" options={{ title: 'Plainbill', headerLargeTitle: true, headerRight: () => <HomeButtons /> }} />
        <Stack.Screen
          name="doc/[id]"
          options={({ route }) => {
            const id = idOf(route.params);
            // A screen opened before a restore shows its document as gone (rule 43cj), header included.
            const d = openedIn(route.params, era) === era ? docs.find(x => x.id === id) : undefined;
            // No document, no button: a header button returning null still draws an empty glass circle on iOS 26.
            return { title: d ? `${title(d.kind)} ${d.number}` : '', headerRight: d ? () => <DocMenu id={id} /> : undefined };
          }}
        />
        <Stack.Screen
          name="client/[id]"
          options={({ route }) => {
            const id = idOf(route.params);
            const known = openedIn(route.params, era) === era && clients.some(x => x.id === id);
            return { title: 'Client', headerRight: known ? () => <ClientDelete id={id} /> : undefined };
          }}
        />
        <Stack.Screen name="pick/[id]" options={{ title: 'Client', presentation: 'modal' }} />
        {/* Its header is drawn over the page (as on iOS 26 anyway), so the page starts below it by itself. A sideways drag
            belongs to the page, which can be zoomed; the edge of the screen still goes back (rule 43ar). */}
        <Stack.Screen name="preview/[id]" options={{ title: 'Preview', headerTransparent: true, fullScreenGestureEnabled: false }} />
        <Stack.Screen name="business" options={{ title: 'My business' }} />
        <Stack.Screen name="unlock" options={{ presentation: 'modal', headerShown: false }} />
      </Stack>
    </ThemeProvider>
  );
}
