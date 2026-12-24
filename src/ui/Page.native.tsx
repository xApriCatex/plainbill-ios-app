// The finished PDF, drawn by the phone's own web view. It has no share button: a PDF leaves only through Send PDF.
import { DomWebView, type DomWebViewRef } from '@expo/dom-webview';
import { useRef } from 'react';

import { useColors } from './theme';

export function Page({ uri }: { uri: string }) {
  const c = useColors();
  const view = useRef<DomWebViewRef>(null);
  return (
    <DomWebView
      ref={view}
      testID="pdf-page"
      source={{ uri }}
      contentInsetAdjustmentBehavior="never"
      // The phone can take the page's memory back while Plainbill is away; it is drawn again, never left white.
      onContentProcessDidTerminate={() => view.current?.reload()}
      style={{ flex: 1, backgroundColor: c.photoBg }}
    />
  );
}
