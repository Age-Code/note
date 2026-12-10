/**
 * 공유받은 주소를 숨긴 WebView로 열고 그 페이지 안에서 도는 스크립트 (웹 클리퍼 content script의 휴대폰판).
 * 확장과 같은 extractPage('본문만')로 페이지를 편집기 문서로 바꿔 앱에 보낸다. 페이지를 고치지 않는다.
 * 빌드: cd mobile && npm run clip → src/share/clipScript.ts
 */
import { extractPage } from '../../src/core/clipPage';

type W = Window & { ReactNativeWebView?: { postMessage(s: string): void }; __noteClipRan?: boolean };
const w = window as W;

function run() {
  if (w.__noteClipRan) return;
  w.__noteClipRan = true;
  let msg: unknown;
  try {
    const r = extractPage(document, 'article');
    msg = { type: 'noteClip', ok: true, title: r.title, url: r.url, doc: r.doc };
  } catch (e) {
    msg = { type: 'noteClip', ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  w.ReactNativeWebView?.postMessage(JSON.stringify(msg));
}

// 늦게 그리는 페이지(지연 로딩·SPA)를 위해 load 뒤 조금 기다린다. load가 끝내 안 오면 8초 뒤 있는 만큼
if (document.readyState === 'complete') setTimeout(run, 1200);
else window.addEventListener('load', () => setTimeout(run, 1200), { once: true });
setTimeout(run, 8000);
