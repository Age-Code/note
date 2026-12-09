/**
 * '새로 만들기' 메뉴의 음성 메모·사진·파일·스케치: 새 노트를 만든 뒤 편집기가 열리면 그 동작을 한 번 실행한다.
 */
export type NoteIntent = 'record' | 'image' | 'file' | 'sketch';

let pending: { guid: string; kind: NoteIntent } | null = null;

export function setNoteIntent(guid: string, kind: NoteIntent) { pending = { guid, kind }; }

/** 이 노트에 걸린 동작이 있으면 꺼내고 지운다 */
export function takeNoteIntent(guid: string): NoteIntent | null {
  if (!pending || pending.guid !== guid) return null;
  const k = pending.kind;
  pending = null;
  return k;
}
