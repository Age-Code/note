/** 일기 지도 (WebView 안의 Leaflet 페이지, mapHtml.ts). 핀을 누르고 '열기'를 누르면 onOpen. */
import { useEffect, useRef } from 'react';
import type { ComponentType, Ref } from 'react';
import { WebView as RNWebView, type WebViewMessageEvent } from 'react-native-webview';
import { MAP_HTML } from './mapHtml';
import type { MapPins } from './diaryMap';

type Injectable = { injectJavaScript(js: string): void };
const WebView = RNWebView as unknown as ComponentType<Record<string, unknown> & { ref?: Ref<Injectable> }>;

/** 지도 페이지는 처음 HTML과 빈 페이지에만 머문다 (링크로 다른 곳에 가지 않는다) */
export const allowMapLoad = (r: { url: string }) => r.url === 'about:blank' || r.url.startsWith('https://note.local/');

export function DiaryMapView({ data, onOpen, dark }: { data: MapPins; onOpen(guid: string): void; dark: boolean }) {
  const web = useRef<Injectable>(null);
  const ready = useRef(false);
  const post = (m: unknown) => web.current?.injectJavaScript(`window.__map && window.__map.receive(${JSON.stringify(JSON.stringify(m))}); true;`);
  const sig = JSON.stringify(data);
  useEffect(() => {
    if (ready.current) post({ type: 'pins', ...data });
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <WebView
      ref={web}
      originWhitelist={['https://note.local', 'about:blank']}
      source={{ html: MAP_HTML, baseUrl: 'https://note.local/' }}
      onMessage={(e: WebViewMessageEvent) => {
        let m: { type?: string; guid?: unknown } | null = null;
        try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
        if (m?.type === 'ready') { ready.current = true; post({ type: 'theme', dark }); post({ type: 'pins', ...data }); }
        if (m?.type === 'open' && typeof m.guid === 'string') onOpen(m.guid);
      }}
      style={{ flex: 1 }}
      setSupportMultipleWindows={false}
      allowFileAccess={false}
      javaScriptEnabled
      onShouldStartLoadWithRequest={allowMapLoad}
    />
  );
}
