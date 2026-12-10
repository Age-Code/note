/** 에디터 JSON → 검색용 평문·체크리스트 요약 */
import { md5Hex } from './id';
import { collectResources, type ResourceRef } from './files';

interface PMNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: PMNode[];
}

const BLOCK = new Set(['paragraph', 'heading', 'blockquote', 'codeBlock', 'listItem', 'taskItem', 'tableCell', 'tableHeader', 'horizontalRule', 'blockMath', 'detailsSummary', 'mermaid', 'linkCard', 'noteTask']);

/** 글이 없는 요소(노트 링크·멘션·수식)가 검색·글자 수에 들어갈 글 */
function atomText(n: PMNode): string | null {
  if (n.type === 'noteLink') return String(n.attrs?.title ?? '');
  if (n.type === 'mention') return `@${String(n.attrs?.label ?? n.attrs?.id ?? '')}`;
  if (n.type === 'inlineMath' || n.type === 'blockMath') return String(n.attrs?.latex ?? '');
  // 도표 글(flowchart LR A --> B …)은 목록 미리보기에 그대로 보이면 어지러워 표시만 남긴다
  if (n.type === 'mermaid') return '[도표]';
  if (n.type === 'noteTask') return String(n.attrs?.title ?? '');
  if (n.type === 'image' && n.attrs?.caption) return ` ${String(n.attrs.caption)} `;
  if (n.type === 'linkCard') return [n.attrs?.title, n.attrs?.description, n.attrs?.href].filter(Boolean).join(' ');
  return null;
}

export interface ContentSummary {
  contentText: string;
  contentHash: string;
  contentLength: number;
  hasTodo: boolean;
  hasCheckedTodo: boolean;
  hasUncheckedTodo: boolean;
  todoDone: number;
  todoTotal: number;
  /** 본문에 든 첨부(이미지·파일) */
  resources: ResourceRef[];
}

export function summarize(doc: unknown): ContentSummary {
  const parts: string[] = [];
  let checked = 0;
  let unchecked = 0;
  const walk = (n: PMNode) => {
    if (n.type === 'taskItem') {
      if (n.attrs?.checked) checked++;
      else unchecked++;
    }
    if (typeof n.text === 'string') parts.push(n.text);
    const a = atomText(n);
    if (a) parts.push(a);
    n.content?.forEach(walk);
    if (n.type && BLOCK.has(n.type)) parts.push('\n');
  };
  if (doc && typeof doc === 'object') walk(doc as PMNode);
  const contentText = parts.join('').replace(/\n{2,}/g, '\n').trim();
  return {
    contentText,
    contentHash: md5Hex(contentText),
    contentLength: [...contentText].length,
    hasTodo: checked + unchecked > 0,
    hasCheckedTodo: checked > 0,
    hasUncheckedTodo: unchecked > 0,
    todoDone: checked,
    todoTotal: checked + unchecked,
    resources: collectResources(doc),
  };
}

/** 본문이 가리키는 다른 노트들 (노트 링크) */
export function noteLinkGuids(doc: unknown): string[] {
  const out = new Set<string>();
  const walk = (n: PMNode) => {
    if (n.type === 'noteLink' && typeof n.attrs?.guid === 'string') out.add(n.attrs.guid);
    n.content?.forEach(walk);
  };
  if (doc && typeof doc === 'object') walk(doc as PMNode);
  return [...out];
}

export const EMPTY_DOC = { type: 'doc', content: [{ type: 'paragraph' }] };
