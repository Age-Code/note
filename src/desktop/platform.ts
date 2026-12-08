/**
 * 지금 화면이 데스크톱 앱(Tauri) 안에서 도는지, 어떤 창인지.
 * 웹에서는 모두 false/'main'이라 웹 동작은 그대로다.
 */
type TauriInternals = { metadata?: { currentWindow?: { label?: string } } };
const internals = (): TauriInternals | undefined =>
  typeof window === 'undefined' ? undefined : (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;

export const isDesktop = !!internals();

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** 창 이름(label): main, quick(빠른 메모), note-<guid>(별도 노트 창) */
export const windowLabel: string = internals()?.metadata?.currentWindow?.label ?? 'main';

export type WindowKind = { kind: 'main' } | { kind: 'quick' } | { kind: 'note'; guid: string };

export function windowKind(label = windowLabel): WindowKind {
  if (label === 'quick') return { kind: 'quick' };
  if (label.startsWith('note-') && label.length > 5) return { kind: 'note', guid: label.slice(5) };
  return { kind: 'main' };
}

/** 단축키 표기 (Mac은 기호, 그 밖은 Ctrl+…) */
export const keyLabel = (mac: string, other: string) => (isMac ? mac : other);
