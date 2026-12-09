/**
 * 페이지 안에서 도는 부분 (chrome.scripting.executeScript로 필요할 때만 넣는다).
 * window.__noteClip(mode)가 페이지를 에디터 문서로 바꿔 돌려준다. 페이지를 고치지 않는다.
 */
import { extractPage, selectionHtml } from '../../src/core/clipPage';
import type { ClipMode } from '../../src/core/clip';

declare global {
  interface Window {
    __noteClip?: (mode: Exclude<ClipMode, 'screenshot' | 'pdf'>) => unknown;
    __noteHasSelection?: () => boolean;
  }
}

window.__noteClip = (mode) => {
  try {
    const sel = mode === 'selection' ? selectionHtml(window.getSelection(), document.baseURI) : '';
    return { ok: true, ...extractPage(document, mode, sel) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
};
window.__noteHasSelection = () => !!window.getSelection() && !window.getSelection()!.isCollapsed && String(window.getSelection()).trim().length > 0;
