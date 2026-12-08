/** 웹 미리보기용 편집기: 같은 편집기 페이지를 iframe으로 띄운다 (기기에서는 EditorView.tsx의 WebView) */
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { EDITOR_HTML } from './editorHtml';
import { handleMessage, type EditorEvents } from './bridge';
import type { ToEditor } from './protocol';
import type { EditorHandle } from './EditorView';

export const EditorView = forwardRef<EditorHandle, EditorEvents & { background: string }>(function EditorView(props, ref) {
  const frame = useRef<HTMLIFrameElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const post = (m: ToEditor) => {
    // 툴바 버튼을 누르면 포커스가 바깥으로 나오므로 iframe으로 돌려준다
    if (m.type === 'command' || m.type === 'link' || m.type === 'insert') frame.current?.focus();
    frame.current?.contentWindow?.postMessage({ __noteIn: JSON.stringify(m) }, '*');
  };
  useImperativeHandle(ref, () => ({ post }));
  useEffect(() => {
    const on = (ev: MessageEvent) => {
      if (ev.source !== frame.current?.contentWindow) return;
      const d = ev.data as { __note?: string } | null;
      if (d && typeof d.__note === 'string') handleMessage(d.__note, post, propsRef.current);
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, []);
  return <iframe ref={frame} srcDoc={EDITOR_HTML} title="노트 본문" style={{ flex: 1, border: 0, width: '100%', height: '100%', background: props.background }} />;
});
