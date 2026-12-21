/** 웹 미리보기용 일기 지도: 같은 페이지를 iframe으로 (기기에서는 DiaryMapView.tsx의 WebView) */
import { useEffect, useRef } from 'react';
import { MAP_HTML } from './mapHtml';
import type { MapPins } from './diaryMap';

const TARGET = typeof window !== 'undefined' && window.location.origin && window.location.origin !== 'null' ? window.location.origin : '*';

export function DiaryMapView({ data, onOpen, dark }: { data: MapPins; onOpen(guid: string): void; dark: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const ready = useRef(false);
  const latest = useRef({ data, onOpen, dark });
  latest.current = { data, onOpen, dark };
  const post = (m: unknown) => frame.current?.contentWindow?.postMessage({ __mapIn: JSON.stringify(m) }, TARGET);
  const sig = JSON.stringify(data);
  useEffect(() => {
    if (ready.current) post({ type: 'pins', ...data });
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const on = (ev: MessageEvent) => {
      if (ev.source !== frame.current?.contentWindow) return;
      const raw = (ev.data as { __map?: unknown } | null)?.__map;
      if (typeof raw !== 'string') return;
      let m: { type?: string; guid?: unknown } | null = null;
      try { m = JSON.parse(raw); } catch { return; }
      if (m?.type === 'ready') { ready.current = true; post({ type: 'theme', dark: latest.current.dark }); post({ type: 'pins', ...latest.current.data }); }
      if (m?.type === 'open' && typeof m.guid === 'string') latest.current.onOpen(m.guid);
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, []);
  return <iframe ref={frame} srcDoc={MAP_HTML} title="일기 지도" style={{ flex: 1, border: 0, width: '100%', height: '100%' }} />;
}
