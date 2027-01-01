/** 편집기의 [[ 노트 링크 · @멘션 — 노트는 이 기기에서 찾고, 사람은 서버(노트를 볼 수 있는 사람)에서 받는다 */
import { noteTitle } from '@core/diary';
import { MentionApi, personLabel } from '@core/comments';
import type { FoundItem } from '../editor/protocol';
import { sheet, toast } from '../ui/dialogs';
import type { Command, ToEditor } from '../editor/protocol';
import { getSession, http } from './server';
import { activeNotes, get } from './store';
import { online } from './share';

const api = new MentionApi(http);

function findNotes(query: string, except: string): FoundItem[] {
  const q = query.trim().toLowerCase();
  return activeNotes()
    .filter((n) => n.guid !== except && (!q || (n.title || '').toLowerCase().includes(q)))
    .sort((a, b) => Number((b.title || '').toLowerCase().startsWith(q)) - Number((a.title || '').toLowerCase().startsWith(q)) || b.updated - a.updated)
    .slice(0, 8)
    .map((n) => ({ guid: n.guid, title: noteTitle(n), hint: get('notebook', n.notebookGuid)?.name }));
}

async function findPeople(owner: string | null, guid: string, query: string): Promise<FoundItem[]> {
  const s = getSession();
  if (!online() || !s) return [];
  // 내 노트는 서버에 올라간 뒤에만
  if (!owner) {
    const n = get('note', guid);
    if (!n || n.usn <= 0) return [];
  }
  const q = query.trim().toLowerCase();
  const list = await api.people(owner ?? s.user.id, guid);
  return list
    .filter((p) => p.email !== s.user.email && (!q || p.email.toLowerCase().includes(q)))
    .map((p) => ({ email: p.email, label: personLabel(p.email), hint: p.email }));
}

/** owner: 공유받은 노트면 주인 id (그때는 노트 링크 찾기는 하지 않는다) */
export const editorFinder = (guid: string, owner: string | null = null) => (kind: 'notes' | 'people', query: string) =>
  kind === 'notes' ? (owner ? [] : findNotes(query, guid)) : findPeople(owner, guid, query);

export function notifyMention(guid: string, email: string, label: string, owner: string | null = null) {
  const s = getSession();
  if (!online() || !s) return;
  api.mention(owner ?? s.user.id, guid, email).then(
    (r) => toast(r.notified ? `${label} 님에게 알림 메일을 보냈습니다` : `${label} 님을 언급했습니다`),
    (e) => toast(e instanceof Error ? e.message : String(e)),
  );
}

/** 툴바 '+' : 사진·파일과 편집기 추가 요소 넣기 */
export function moreSheet(post: (m: ToEditor) => void, attach: (a: 'image' | 'camera' | 'file') => void, noteLink = true) {
  const cmd = (name: Command) => () => post({ type: 'command', name });
  return sheet([
    { label: '사진', onPress: () => attach('image') },
    { label: '사진 찍기', onPress: () => attach('camera') },
    { label: '파일', onPress: () => attach('file') },
    ...(noteLink ? [{ label: '노트 링크  [[', onPress: cmd('noteLink') }] : []),
    { label: '사람 언급  @', onPress: cmd('mention') },
    { label: '토글', onPress: cmd('toggle') },
    { label: '콜아웃', onPress: cmd('callout') },
    { label: '목차', onPress: cmd('toc') },
    { label: '수식', onPress: cmd('math') },
    { label: '수식 블록', onPress: cmd('mathBlock') },
    { label: '도표 (Mermaid)', onPress: cmd('diagram') },
    { label: '고른 글 암호화', onPress: cmd('encrypt') },
    { label: '표: 이 열 오름차순 정렬', onPress: cmd('tableSortAsc') },
    { label: '표: 이 열 내림차순 정렬', onPress: cmd('tableSortDesc') },
    { label: '표: 이 열로 거르기', onPress: cmd('tableFilter') },
    { label: '표: 이 열까지 고정·풀기', onPress: cmd('tableFreeze') },
  ], '넣기');
}

/** 표 안에서 툴바의 표 단추를 누르면: 행·열 더하기와 지우기, 칸 크기, 정렬 */
export function tableSheet(post: (m: ToEditor) => void) {
  const item = (label: string, name: Command, more: { divider?: boolean; danger?: boolean } = {}) => ({ label, ...more, onPress: () => post({ type: 'command', name }) });
  return sheet([
    item('아래에 행 추가', 'tableRowAfter'),
    item('위에 행 추가', 'tableRowBefore'),
    item('오른쪽에 열 추가', 'tableColAfter'),
    item('왼쪽에 열 추가', 'tableColBefore'),
    item('이 열 넓게', 'tableColWider', { divider: true }),
    item('이 열 좁게', 'tableColNarrower'),
    item('이 행 높게', 'tableRowTaller'),
    item('이 행 낮게', 'tableRowShorter'),
    item('칸 크기 처음대로', 'tableSizeReset'),
    item('머리글 행 켜기·끄기', 'tableHeaderRow', { divider: true }),
    item('이 열 오름차순 정렬', 'tableSortAsc'),
    item('이 열 내림차순 정렬', 'tableSortDesc'),
    item('이 열로 거르기', 'tableFilter'),
    item('이 열까지 고정·풀기', 'tableFreeze'),
    item('이 행 삭제', 'tableRowDelete', { divider: true, danger: true }),
    item('이 열 삭제', 'tableColDelete', { danger: true }),
    item('표 삭제', 'tableDelete', { danger: true }),
  ], '표');
}
