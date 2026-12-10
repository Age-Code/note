/** 노트 웹 주소 — 서버의 웹 앱에서 바로 열린다(?note=<guid>, 웹 클리퍼 '웹에서 열기'와 같은 꼴). */
import { apiUrl } from '../db/server';
import { isDesktop } from '../desktop/platform';

/** 서버가 없으면(데스크톱 '이 컴퓨터에만 저장') null */
export function noteWebUrl(guid: string): string | null {
  const base = apiUrl() || (isDesktop ? '' : location.origin);
  return base ? `${base.replace(/\/+$/, '')}/?note=${encodeURIComponent(guid)}` : null;
}
