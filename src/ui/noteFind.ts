/**
 * 검색 결과에서 고른 노트가 열리면 본문의 찾은 곳으로 가도록 검색어를 건넨다 (noteIntent와 같은 방식).
 * 이미 열려 있는 편집기는 알림을 받아 바로 옮겨 간다.
 */
let pending: { guid: string; query: string } | null = null;
const listeners = new Set<() => void>();

export function setNoteFind(guid: string, query: string) {
  pending = query.trim() ? { guid, query } : null;
  listeners.forEach((f) => f());
}

/** 이 노트로 건넨 검색어가 있으면 꺼내고 지운다 */
export function takeNoteFind(guid: string): string | null {
  if (!pending || pending.guid !== guid) return null;
  const q = pending.query;
  pending = null;
  return q;
}

export function onNoteFind(f: () => void): () => void {
  listeners.add(f);
  return () => { listeners.delete(f); };
}
