/** 노트 합치기 (Evernote 'Merge notes') — 웹 repo.mergeNotes·휴대폰 store.mergeNotes가 같이 쓴다 */
import { noteTitle } from './diary';
import type { Guid, Note } from './types';
import { LIMITS } from './limits';

export interface MergeOptions {
  /** 원본 노트 사본 남기기 (첫 노트도 그대로 두고 새 노트를 만든다) */
  keepOriginals?: boolean;
  /** 합친 내용 사이에 구분선 (기본 켬) */
  dividers?: boolean;
  /** 합친 내용에 노트 제목 넣기 */
  titles?: boolean;
}

/** 차례대로 이어 붙인 본문과 모은 태그 */
export function mergedContent(notes: Pick<Note, 'title' | 'content' | 'tagGuids'>[], opts: MergeOptions = {}): { content: unknown; tagGuids: Guid[] } {
  const blocks: unknown[] = [];
  notes.forEach((n, i) => {
    if (i > 0 && opts.dividers !== false) blocks.push({ type: 'horizontalRule' });
    if (opts.titles) blocks.push({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: noteTitle(n) }] });
    blocks.push(...structuredClone((n.content as { content?: unknown[] } | null)?.content ?? []));
  });
  return {
    content: { type: 'doc', content: blocks.length ? blocks : [{ type: 'paragraph' }] },
    tagGuids: [...new Set(notes.flatMap((n) => n.tagGuids))].slice(0, LIMITS.NOTE_TAGS_MAX),
  };
}
