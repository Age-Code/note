/**
 * 공유·노트 기록 (3단계를 휴대폰에서) — 웹과 같은 src/core/sharing·history를 자체 서버 연결(http)로 쓴다.
 * 공유받은 노트는 기기에 저장하지 않고 열 때마다 서버에서 읽는다(온라인 전용, 웹과 같은 규칙).
 */
import { ShareApi, shareUrl } from '@core/sharing';
import { HistoryApi } from '@core/history';
import { CommentApi } from '@core/comments';
import { CalFeedApi } from '@core/ical';
import { getServerUrl, getSession, http, sync } from './server';
import { get } from './store';

export const shareApi = new ShareApi(http);
export const historyApi = new HistoryApi(http);
export const commentApi = new CommentApi(http);
export const calFeedApi = new CalFeedApi(http);

/** 서버에 로그인돼 있어야 공유·기록을 쓸 수 있다 */
export const online = () => !!getSession() && !!getServerUrl();
export const myId = () => getSession()?.user.id ?? '';

/** 링크 주소: 휴대폰에는 화면 주소가 없으므로 서버 주소(라즈베리파이가 웹 화면도 같이 줌)를 쓴다 */
export const linkFor = (token: string) => shareUrl(token, getServerUrl());

/**
 * 아직 서버에 올라가지 않은 노트·노트북은 공유·기록을 못 본다.
 * 먼저 동기화하고, 그래도 올라가지 않았으면 이유를 돌려준다.
 */
export async function ensureUploaded(kind: 'note' | 'notebook', guid: string): Promise<string | null> {
  if (!online()) return '서버에 로그인해야 쓸 수 있습니다. 더보기에서 로그인하세요.';
  const row = get(kind, guid);
  if (row && row.usn > 0 && !row.dirty) return null;
  await sync.syncNow();
  const after = get(kind, guid);
  if (!after || after.usn <= 0) return sync.status.error ? `동기화하지 못했습니다: ${sync.status.error}` : '아직 서버에 올라가지 않았습니다. 잠시 뒤 다시 시도하세요.';
  return null;
}
