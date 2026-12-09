/**
 * 공유·노트 기록 (3단계를 휴대폰에서) — 웹과 같은 src/core/sharing·history를 자체 서버 연결(http)로 쓴다.
 * 공유받은 노트는 기기에 저장하지 않고 열 때마다 서버에서 읽는다(온라인 전용, 웹과 같은 규칙).
 */
import { ShareApi, shareUrl } from '@core/sharing';
import { HistoryApi } from '@core/history';
import { CommentApi } from '@core/comments';
import { CalFeedApi } from '@core/ical';
import { isEmail, MAX_MAIL_TO, parseRecipients, SendNoteApi } from '@core/sendNote';
import { SemanticApi } from '@core/semantic';
import { SpacesApi } from '@core/spaces';
import { AssignApi } from '@core/assign';
import { CalSyncApi } from '@core/calsync';
import { prompt, toast } from '../ui/dialogs';
import { getServerUrl, getSession, http, sync } from './server';
import { get } from './store';

export const shareApi = new ShareApi(http);
export const historyApi = new HistoryApi(http);
export const commentApi = new CommentApi(http);
export const calFeedApi = new CalFeedApi(http);
export const sendNoteApi = new SendNoteApi(http);
export const semanticApi = new SemanticApi(http);
export const spacesApi = new SpacesApi(http);
export const assignApi = new AssignApi(http);
export const calSyncApi = new CalSyncApi(http);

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

/** 노트를 메일로 보내기: 받는 사람 → 함께 보낼 말 → 서버가 HTML 메일로 보낸다(그림·첨부 포함) */
export async function sendByMail(guid: string, title: string) {
  const raw = await prompt({ title: '메일로 보내기', message: `'${title || '제목 없음'}'을(를) 받을 메일 주소 (쉼표로 여러 명, 최대 ${MAX_MAIL_TO}명)`, placeholder: 'name@example.com', ok: '다음' });
  if (raw == null) return;
  const to = parseRecipients(raw);
  const bad = to.find((t) => !isEmail(t));
  if (!to.length) return toast('메일 주소를 적어 주세요.');
  if (bad) return toast(`메일 주소가 올바르지 않습니다: ${bad}`);
  if (to.length > MAX_MAIL_TO) return toast(`한 번에 ${MAX_MAIL_TO}명까지 보낼 수 있습니다.`);
  const message = await prompt({ title: '함께 보낼 말 (선택)', placeholder: '비워 두어도 됩니다', ok: '보내기' });
  if (message == null) return;
  const why = await ensureUploaded('note', guid);
  if (why) return toast(why);
  try {
    const r = await sendNoteApi.send(myId(), guid, to, message);
    toast(`${r.sent}명에게 메일을 보냈습니다.${r.leftOut.length ? ` 크기 제한으로 뺀 첨부 ${r.leftOut.length}개가 있습니다.` : ''}`);
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e));
  }
}
