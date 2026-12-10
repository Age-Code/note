import type { Note } from './types';

/**
 * 서버에서 받은 노트의 빠진 칸을 채운다. API·외부 도구로 만든 노트에 attributes·contentLength 등이 없으면
 * 화면 곳곳이 그 값을 읽다가 앱 전체가 하얗게 멈췄다 (점검 12-10). 웹·휴대폰이 같이 쓴다.
 */
export function withNoteDefaults(n: Note): Note {
  const t = typeof n.updated === 'number' ? n.updated : typeof n.created === 'number' ? n.created : 0;
  return {
    ...n,
    title: typeof n.title === 'string' ? n.title : '',
    contentText: typeof n.contentText === 'string' ? n.contentText : '',
    contentHash: typeof n.contentHash === 'string' ? n.contentHash : '',
    contentLength: typeof n.contentLength === 'number' ? n.contentLength : 0,
    created: typeof n.created === 'number' ? n.created : t,
    updated: t,
    deleted: n.deleted ?? null,
    active: n.active !== false,
    tagGuids: Array.isArray(n.tagGuids) ? n.tagGuids : [],
    attributes: n.attributes && typeof n.attributes === 'object' ? n.attributes : {},
    hasTodo: !!n.hasTodo,
    hasCheckedTodo: !!n.hasCheckedTodo,
    hasUncheckedTodo: !!n.hasUncheckedTodo,
  };
}
