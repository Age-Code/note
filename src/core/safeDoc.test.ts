import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import { TableMap } from '@tiptap/pm/tables';
import { safeDoc } from './safeDoc';

const cell = (attrs: Record<string, unknown>) => ({ type: 'tableCell', attrs, content: [{ type: 'paragraph', content: [{ type: 'text', text: 't' }] }] });
const table = (attrs: Record<string, unknown>) => ({ type: 'doc', content: [{ type: 'table', content: [{ type: 'tableRow', content: [cell(attrs), cell({ colspan: 1, rowspan: 1, colwidth: null })] }] }] });

describe('safeDoc', () => {
  it('정상 문서는 같은 객체 그대로', () => {
    const d = table({ colspan: 1, rowspan: 1, colwidth: [120] });
    expect(safeDoc(d)).toBe(d);
  });

  it('표 칸의 숫자가 아닌 colspan·rowspan·colwidth를 고쳐 표 계산이 멈추지 않는다', () => {
    const schema = getSchema([StarterKit, TableKit]);
    for (const bad of [{ colspan: 'x' }, { colspan: '"><b>' }, { rowspan: 'x' }, { colspan: -1 }, { colspan: 1.5 }, { colspan: 1e9 }, { colwidth: ['x'] }, { colwidth: [1, 2] }, { colwidth: 'x' }, { colspan: null }]) {
      const raw = table({ colspan: 1, rowspan: 1, colwidth: null, ...bad });
      // 고치기 전: 표 계산이 예외를 던지는 경우가 있다 (앱 전체 흰 화면의 원인)
      const fixed = safeDoc(raw);
      const node = schema.nodeFromJSON(fixed);
      expect(() => TableMap.get(node.firstChild!)).not.toThrow();
      const a = (fixed as typeof raw).content[0].content[0].content[0].attrs as Record<string, unknown>;
      expect(Number.isInteger(a.colspan) && (a.colspan as number) >= 1 && (a.colspan as number) <= 1000).toBe(true);
      expect(Number.isInteger(a.rowspan)).toBe(true);
    }
  });

  it('제목 단계·글 노드·속성 모양', () => {
    const d = safeDoc({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: '1 onclick' }, content: [{ type: 'text', text: 'h' }] },
        { type: 'paragraph', content: [{ type: 'text', text: '' }, { type: 'text' }, null, 'x', { type: 'text', text: 'ok', marks: 'bad' }] },
        { type: 'paragraph', attrs: [1, 2], content: 'nope' },
      ],
    }) as { content: { attrs?: Record<string, unknown>; content?: unknown[]; marks?: unknown }[] };
    expect(d.content[0].attrs!.level).toBe(1);
    expect(d.content[1].content).toEqual([{ type: 'text', text: 'ok' }]);
    expect(d.content[2]).toEqual({ type: 'paragraph' });
  });

  it('문서가 아니면 빈 문서, HTML 문자열은 그대로', () => {
    expect(safeDoc(null)).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
    expect(safeDoc({ type: 'paragraph' })).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
    expect(safeDoc('<p>x</p>')).toBe('<p>x</p>');
  });
});
