/** 노트 본문 편집기: WebView 안의 Tiptap 페이지(editorHtml.ts). 웹 앱과 같은 문서 형식을 쓴다. */
import { forwardRef, useImperativeHandle, useRef } from 'react';
import { WebView as RNWebView, type WebViewMessageEvent } from 'react-native-webview';
import type { ComponentType, Ref } from 'react';
import { EDITOR_HTML } from './editorHtml';
import { handleMessage, type EditorEvents } from './bridge';
import type { ToEditor } from './protocol';
import { getMode, getServerUrl } from '../lib/server';

/** load에 서버 주소를 붙인다 (편집기가 도표 그리기 도구를 서버에서 받는다) */
const withServer = (m: ToEditor): ToEditor => (m.type === 'load' ? { ...m, serverUrl: getMode() === 'server' ? getServerUrl() || null : null } : m);

// react-native-webview 14의 타입이 RN 0.88 타입과 겹쳐 props가 never가 되므로 필요한 만큼만 다시 적는다
type Injectable = { injectJavaScript(js: string): void };
const WebView = RNWebView as unknown as ComponentType<Record<string, unknown> & { ref?: Ref<Injectable> }>;

export interface EditorHandle {
  post(m: ToEditor): void;
}

export const EditorView = forwardRef<EditorHandle, EditorEvents & { background: string }>(function EditorView(props, ref) {
  const web = useRef<Injectable>(null);
  const post = (m: ToEditor) => web.current?.injectJavaScript(`window.__note && window.__note.receive(${JSON.stringify(withServer(m))}); true;`);
  useImperativeHandle(ref, () => ({ post }));
  return (
    <WebView
      ref={web}
      originWhitelist={['*']}
      source={{ html: EDITOR_HTML, baseUrl: 'https://note.local/' }}
      onMessage={(e: WebViewMessageEvent) => handleMessage(e.nativeEvent.data, post, props)}
      style={{ flex: 1, backgroundColor: props.background }}
      containerStyle={{ backgroundColor: props.background }}
      keyboardDisplayRequiresUserAction={false}
      hideKeyboardAccessoryView
      automaticallyAdjustContentInsets={false}
      contentInsetAdjustmentBehavior="never"
      setSupportMultipleWindows={false}
      allowFileAccess={false}
      javaScriptEnabled
      domStorageEnabled
      // 링크를 누르면 편집기 안에서 열지 않는다
      onShouldStartLoadWithRequest={(r: { url: string }) => r.url === 'about:blank' || r.url.startsWith('https://note.local') || r.url.startsWith('data:')}
    />
  );
});
