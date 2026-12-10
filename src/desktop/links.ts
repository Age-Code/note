/**
 * 데스크톱 앱: 바깥 링크(http·https·mailto)는 앱 창을 떠나지 않고 기본 브라우저·메일 앱으로 연다.
 * 노트 안 링크 클릭과 window.open을 모두 가로챈다.
 */
import { openExternal } from './bridge';
import { guidFromInternalUrl } from '../ui/noteLink';

/** 노트 안의 내부 링크(note-app://note/<guid>)를 누르면 이 창에서 연다 */
export const OPEN_NOTE_EVENT = 'sn:open-note';

const EXTERNAL = /^(https?:|mailto:)/i;

export function routeExternalLinks() {
  document.addEventListener(
    'click',
    (e) => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.hasAttribute('download')) return;
      const href = a.href;
      const guid = guidFromInternalUrl(a.getAttribute('href') ?? '');
      if (guid) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent(OPEN_NOTE_EVENT, { detail: guid }));
        return;
      }
      if (!EXTERNAL.test(href) || new URL(href).origin === location.origin) return;
      e.preventDefault();
      void openExternal(href);
    },
    true,
  );
  const original = window.open.bind(window);
  window.open = (url?: string | URL, target?: string, features?: string) => {
    const href = url ? String(url) : '';
    if (EXTERNAL.test(href)) {
      void openExternal(href);
      return null;
    }
    return original(url, target, features);
  };
}
