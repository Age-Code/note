/**
 * 데스크톱 앱: 바깥 링크(http·https·mailto)는 앱 창을 떠나지 않고 기본 브라우저·메일 앱으로 연다.
 * 노트 안 링크 클릭과 window.open을 모두 가로챈다.
 */
import { openExternal } from './bridge';

const EXTERNAL = /^(https?:|mailto:)/i;

export function routeExternalLinks() {
  document.addEventListener(
    'click',
    (e) => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.hasAttribute('download')) return;
      const href = a.href;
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
