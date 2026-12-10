// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import { compareCells, sortedTable } from './tableTools';
import { summarize } from '../core/content';
import { toMarkdown } from '../core/markdown';
import { docToEnml } from '../core/enex';
import { isTagColor, tagColorHex } from '../core/tagColors';

const schema = getSchema([StarterKit, TableKit]);
const cell = (type: string, text: string, attrs: Record<string, unknown> = {}) => ({ type, attrs, content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }] });
const table = (head: string[], rows: string[][]) => schema.nodeFromJSON({
  type: 'table',
  content: [
    { type: 'tableRow', content: head.map((h) => cell('tableHeader', h)) },
    ...rows.map((r) => ({ type: 'tableRow', content: r.map((c) => cell('tableCell', c)) })),
  ],
});
const col = (t: ReturnType<typeof table>, i: number) => { const out: string[] = []; t.forEach((r) => out.push(r.child(i).textContent)); return out; };

describe('표 열 고정', () => {
  it('커서 열까지 고정하고 다시 누르면 푼다, HTML로 오가도 남는다', async () => {
    const { Editor } = await import('@tiptap/core');
    const { TableTools, currentTableFreeze } = await import('./tableTools');
    const ed = new Editor({ element: document.createElement('div'), extensions: [StarterKit, TableKit.configure({ table: { renderWrapper: true } }), TableTools], content: { type: 'doc', content: [table(['이름', '점수', '메모'], [['철수', '9', '가']]).toJSON()] } });
    let at = -1;
    ed.state.doc.descendants((n, p) => { if (n.isText && n.text === '9') at = p; });
    ed.commands.setTextSelection(at);
    expect(currentTableFreeze(ed.state)).toBe(0);
    expect(ed.commands.toggleTableFreeze()).toBe(true);
    expect(currentTableFreeze(ed.state)).toBe(2);
    const html = ed.getHTML();
    expect(html).toContain('data-freeze-cols="2"');
    // 고정 칸 표시(왼쪽 두 열)
    expect(ed.view.dom.querySelectorAll('td.sn-frozen, th.sn-frozen').length).toBe(4);
    const ed2 = new Editor({ element: document.createElement('div'), extensions: [StarterKit, TableKit, TableTools], content: html });
    expect(ed2.state.doc.child(0).attrs.freezeCols).toBe(2);
    ed2.destroy();
    ed.commands.toggleTableFreeze();
    expect(currentTableFreeze(ed.state)).toBe(0);
    expect(ed.getHTML()).not.toContain('data-freeze-cols');
    ed.destroy();
  });
});

describe('표 정렬', () => {
  it('숫자·날짜·글을 알맞게 비교하고 빈 칸은 뒤로', () => {
    expect(compareCells('9', '10')).toBeLessThan(0);
    expect(compareCells('1,200원', '300원')).toBeGreaterThan(0);
    expect(compareCells('2026-01-05', '2025-12-31')).toBeGreaterThan(0);
    expect(compareCells('가나', '다라')).toBeLessThan(0);
    expect(compareCells('', 'a')).toBeGreaterThan(0);
  });
  it('머리글은 두고 행을 정렬', () => {
    const t = table(['이름', '점수'], [['철수', '9'], ['영희', '10'], ['민수', ''], ['가람', '2']]);
    const asc = sortedTable(t, 1, 'asc')!;
    expect(col(asc, 1)).toEqual(['점수', '2', '9', '10', '']);
    const desc = sortedTable(t, 1, 'desc')!;
    expect(col(desc, 1)).toEqual(['점수', '10', '9', '2', '']);
    expect(col(sortedTable(t, 0, 'asc')!, 0)).toEqual(['이름', '가람', '민수', '영희', '철수']);
  });
  it('정렬 뒤 커서는 같은 행·열 칸에 남는다', async () => {
    const { Editor } = await import('@tiptap/core');
    const { TableTools } = await import('./tableTools');
    const ed = new Editor({ element: document.createElement('div'), extensions: [StarterKit, TableKit, TableTools], content: { type: 'doc', content: [table(['이름', '점수'], [['철수', '9'], ['영희', '10']]).toJSON()] } });
    // '철수' 행의 점수 칸(9)에 커서
    let at = -1;
    ed.state.doc.descendants((n, p) => { if (n.isText && n.text === '9') at = p; });
    ed.commands.setTextSelection(at);
    expect(ed.commands.sortTableByColumn('desc')).toBe(true);
    const $c = ed.state.selection.$from;
    expect($c.parent.textContent).toBe('9');
    expect(col(ed.state.doc.child(0), 1)).toEqual(['점수', '10', '9']);
    ed.destroy();
  });
  it('세로로 합친 칸이 있으면 정렬하지 않는다', () => {
    const t = schema.nodeFromJSON({ type: 'table', content: [
      { type: 'tableRow', content: [cell('tableCell', 'a', { rowspan: 2 }), cell('tableCell', '1')] },
      { type: 'tableRow', content: [cell('tableCell', '2')] },
    ] });
    expect(sortedTable(t, 0, 'asc')).toBeNull();
  });
});

describe('도표·태그 색', () => {
  const doc = { type: 'doc', content: [{ type: 'mermaid', attrs: { code: 'flowchart TD\n  A --> B', svg: '<svg/>' } }] };
  it('미리보기는 [도표], 마크다운·ENEX에는 도표 글이 들어간다', () => {
    expect(summarize(doc).contentText).toBe('[도표]');
    expect(toMarkdown('t', doc)).toContain('```mermaid\nflowchart TD\n  A --> B\n```');
    expect(docToEnml(doc)).toContain('-en-codeblock:true;');
    expect(docToEnml(doc)).toContain('A --&gt; B');
  });
  it('태그 색 이름', () => {
    expect(isTagColor('red')).toBe(true);
    expect(isTagColor('#fff')).toBe(false);
    expect(tagColorHex('teal')).toBe('#2fa4b8');
    expect(tagColorHex(null)).toBeNull();
  });
});
