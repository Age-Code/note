/** 노트 웹 주소 — 서버의 웹 앱에서 바로 열린다(?note=<guid>, 웹 클리퍼 '웹에서 열기'와 같은 꼴). */
import { apiUrl } from '../db/server';
import { isDesktop } from '../desktop/platform';

/** 서버가 없으면(데스크톱 '이 컴퓨터에만 저장') null */
export function noteWebUrl(guid: string): string | null {
  const base = apiUrl() || (isDesktop ? '' : location.origin);
  return base ? `${base.replace(/\/+$/, '')}/?note=${encodeURIComponent(guid)}` : null;
}

/** 내부 링크 (Evernote '내부 링크 복사'): 데스크톱 앱이 OS에 등록한 주소라 다른 앱에서 눌러도 앱에서 이 노트가 열린다 */
export const NOTE_SCHEME = 'note-app';
export const noteInternalUrl = (guid: string) => `${NOTE_SCHEME}://note/${encodeURIComponent(guid)}`;
/** note-app://note/<guid> → guid (아니면 null) */
export function guidFromInternalUrl(href: string): string | null {
  const m = /^note-app:\/\/note\/([A-Za-z0-9_-]{1,64})\/?$/.exec(href.trim());
  return m ? m[1] : null;
}
