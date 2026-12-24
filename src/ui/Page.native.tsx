// The finished PDF, drawn by the phone's own web view. It has no share button: a PDF leaves only through Send PDF.
import { DomWebView, type DomWebViewRef } from '@expo/dom-webview';
import { useRef } from 'react';

import { useColors } from './theme';

/** Dying again this soon after being drawn again is not the phone tidying up while Plainbill was away: it can't draw it. */
const AGAIN_MS = 10_000;

/** [onFailed]: the page can't be drawn. The view says only that its drawing process died, never that a file did not open. */
export function Page({ uri, onFailed }: { uri: string; onFailed: () => void }) {
  const c = useColors();
  const view = useRef<DomWebViewRef>(null);
  const died = useRef(-Infinity);
  return (
    <DomWebView
      ref={view}
      testID="pdf-page"
      source={{ uri }}
      contentInsetAdjustmentBehavior="never"
      // The phone can take the page's memory back while Plainbill is away; it is drawn again, never left white.
      onContentProcessDidTerminate={() => {
        const now = performance.now();
        const again = now - died.current < AGAIN_MS;
        died.current = now;
        if (again) onFailed();
        else view.current?.reload();
      }}
      style={{ flex: 1, backgroundColor: c.photoBg }}
    />
  );
}
