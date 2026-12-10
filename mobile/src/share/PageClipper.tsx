/**
 * 공유받은 주소를 화면 뒤 숨긴 WebView로 열어 본문을 뽑는다 (웹 클리퍼의 '본문만'과 같은 규칙, clipScript.ts).
 * 페이지 안에서 도는 결과라 페이지가 바꿔칠 수 있으므로 cleanClipDoc로 거른다.
 * 25초 안에 못 받으면 null(→ 북마크로 저장).
 */
import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView as RNWebView, type WebViewMessageEvent } from 'react-native-webview';
import type { ComponentType } from 'react';
import { readClipMessage, type PageResult } from '@core/shareIn';
import { CLIP_SCRIPT } from './clipScript';

export type { PageResult };

// react-native-webview 14 타입이 RN 0.88과 겹쳐 props가 never가 되므로 다시 적는다 (EditorView와 같음)
const WebView = RNWebView as unknown as ComponentType<Record<string, unknown>>;

const TIMEOUT_MS = 25_000;

/** 숨긴 WebView가 옮겨 갈 수 있는 주소: 웹 페이지만 (intent:·앱 주소·file: 등은 막는다) */
export const allowPage = (r: { url: string }) => /^https?:\/\//i.test(r.url) || r.url === 'about:blank';

export function PageClipper({ url, onDone }: { url: string; onDone(page: PageResult | null, pageTitle: string): void }) {
  const done = useRef(false);
  const title = useRef('');
  const finish = (p: PageResult | null) => {
    if (done.current) return;
    done.current = true;
    onDone(p, title.current);
  };
  useEffect(() => {
    const t = setTimeout(() => finish(null), TIMEOUT_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <View pointerEvents="none" style={styles.hidden}>
      <WebView
        source={{ uri: url }}
        originWhitelist={['http://*', 'https://*']}
        injectedJavaScript={`${CLIP_SCRIPT};true;`}
        onMessage={(e: WebViewMessageEvent) => {
          const r = readClipMessage(e.nativeEvent.data);
          if (r !== undefined) finish(r);
        }}
        onLoadEnd={(e: { nativeEvent: { title?: string } }) => {
          if (e.nativeEvent.title) title.current = e.nativeEvent.title;
        }}
        onError={() => finish(null)}
        onHttpError={(e: { nativeEvent: { statusCode: number } }) => {
          if (e.nativeEvent.statusCode >= 400) finish(null);
        }}
        onShouldStartLoadWithRequest={allowPage}
        javaScriptEnabled
        domStorageEnabled
        incognito
        allowFileAccess={false}
        setSupportMultipleWindows={false}
        javaScriptCanOpenWindowsAutomatically={false}
        mediaPlaybackRequiresUserAction
        allowsInlineMediaPlayback={false}
        style={styles.web}
      />
    </View>
  );
}

// 크기가 0이면 페이지가 그려지지 않는 WebView가 있어 화면 크기로 두되 보이지 않게
const styles = StyleSheet.create({
  hidden: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, opacity: 0 },
  web: { flex: 1 },
});
