/**
 * 웹 앱 설치(PWA): 서비스 워커 등록 · 브라우저의 '설치' 기회(beforeinstallprompt) 잡아 두기 · 창 제목줄 색을 테마에 맞추기.
 * 데스크톱 앱(Tauri)과 개발 서버(npm run dev)에서는 아무것도 하지 않는다.
 */
import { useSyncExternalStore } from 'react';
import { isDesktop } from '../desktop/platform';

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** 이미 설치한 앱 창(독립 창)에서 열려 있는가 */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** 이 화면에서 '앱으로 설치'를 보여 줄지: 웹 브라우저에서, 아직 앱 창이 아닐 때 */
export const canOfferInstall = () => !isDesktop && !isStandalone() && !installed;

/**
 * 설치 안내 상태: 'ready' = 브라우저가 설치 창을 줄 수 있음(크롬·엣지), 'manual' = 방법 안내만(사파리 등),
 * 'hidden' = 데스크톱 앱·이미 설치한 앱 창이라 보이지 않음
 */
export function useInstallState(): 'ready' | 'manual' | 'hidden' {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => (!canOfferInstall() ? 'hidden' : deferred ? 'ready' : 'manual'),
  );
}

/** 설치 창 띄우기. 띄웠으면 true(사용자가 고른 결과와 상관없이), 브라우저가 기회를 안 줬으면 false */
export async function promptInstall(): Promise<boolean> {
  const e = deferred;
  if (!e) return false;
  deferred = null;
  emit();
  await e.prompt();
  const { outcome } = await e.userChoice.catch(() => ({ outcome: 'dismissed' as const }));
  if (outcome === 'accepted') installed = true;
  emit();
  return true;
}

/** 지금 브라우저에 맞는 설치 방법 안내 (설치 창을 바로 띄울 수 없을 때) */
export function installHelp(): string {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (ios) return '사파리 아래쪽 공유 단추(네모에서 화살표)를 누른 뒤 "홈 화면에 추가"를 고르세요. 홈 화면의 note 아이콘으로 열면 앱처럼 전체 화면으로 열립니다.';
  if (/Android/.test(ua)) return '크롬 오른쪽 위 ⋮ 메뉴에서 "앱 설치" 또는 "홈 화면에 추가"를 고르세요.';
  if (/Edg\//.test(ua)) return '엣지 주소창 오른쪽의 앱 설치 아이콘을 누르거나, 오른쪽 위 … 메뉴 → 앱 → "이 사이트를 앱으로 설치"를 고르세요.';
  if (/Chrome\//.test(ua)) return '크롬 주소창 오른쪽의 설치 아이콘(모니터에 아래 화살표)을 누르거나, 오른쪽 위 ⋮ 메뉴 → 전송, 저장, 공유 → "페이지를 앱으로 설치"를 고르세요.';
  if (/Safari\//.test(ua) && /Macintosh/.test(ua)) return '사파리 메뉴 막대의 파일 → "Dock에 추가"를 고르세요.';
  return '크롬이나 엣지에서 열면 주소창의 설치 아이콘으로 앱처럼 설치할 수 있습니다.';
}

/** 창 제목줄·휴대폰 상태줄 색을 지금 테마의 바탕색에 맞춘다 */
function syncThemeColor() {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) return;
  const apply = () => {
    const c = getComputedStyle(document.documentElement).getPropertyValue('--app').trim();
    if (c) meta.content = c;
  };
  apply();
  new MutationObserver(apply).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

export function setupPwa() {
  if (isDesktop) return;
  window.addEventListener('beforeinstallprompt', (e) => {
    // 브라우저 기본 띠 대신 계정 메뉴의 '앱으로 설치'에서 띄운다 (주소창 아이콘은 그대로 보인다)
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    emit();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    deferred = null;
    emit();
  });
  syncThemeColor();
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((err) => console.warn('서비스 워커 등록 실패', err));
  });
}
