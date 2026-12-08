/** 에디터 JSON → 검색용 평문·체크리스트 요약 */
import { md5Hex } from './id';
import { collectResources, type ResourceRef } from './files';

interface PMNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: PMNode[];
}

const BLOCK = new Set(['paragraph', 'heading', 'blockquote', 'codeBlock', 'listItem', 'taskItem', 'tableCell', 'tableHeader', 'horizontalRule']);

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

export const EMPTY_DOC = { type: 'doc', content: [{ type: 'paragraph' }] };
