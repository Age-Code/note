/**
 * 편집기 밖(새로 만들기 메뉴·노트 목록 오른쪽 클릭)에서 고른 동작을, 그 노트의 편집기가 열리면 실행한다.
 * 이미 열려 있는 편집기는 알림을 받아 바로 실행한다.
 */
export type NoteIntent = 'record' | 'image' | 'file' | 'sketch' | 'move' | 'copy' | 'tags' | 'info' | 'template' | 'print' | 'pdf' | 'share' | 'history';

let pending: { guid: string; kind: NoteIntent } | null = null;
const listeners = new Set<() => void>();

export function setNoteIntent(guid: string, kind: NoteIntent) {
  pending = { guid, kind };
  listeners.forEach((f) => f());
}

/** 이 노트에 걸린 동작이 있으면 꺼내고 지운다 */
export function takeNoteIntent(guid: string): NoteIntent | null {
  if (!pending || pending.guid !== guid) return null;
  const k = pending.kind;
  pending = null;
  return k;
}

export function onNoteIntent(f: () => void): () => void {
  listeners.add(f);
  return () => { listeners.delete(f); };
}
