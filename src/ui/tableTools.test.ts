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

describe('표 칸 추가와 크기', () => {
  const open = async (content: unknown) => {
    const { Editor } = await import('@tiptap/core');
    const { NoteTableKit, TableResize } = await import('./tableResize');
    const { TableTools } = await import('./tableTools');
    return new Editor({ element: document.createElement('div'), extensions: [StarterKit, NoteTableKit, TableTools, TableResize], content: content as object });
  };
  const at = (ed: Awaited<ReturnType<typeof open>>, text: string) => { let p = -1; ed.state.doc.descendants((n, q) => { if (n.isText && n.text === text) p = q; }); ed.commands.setTextSelection(p); };
  const cellW = (text: string, w: number[] | null, attrs = {}) => cell('tableCell', text, { colwidth: w, colspan: w?.length ?? 1, ...attrs });
  const row = (cells: unknown[], attrs = {}) => ({ type: 'tableRow', attrs, content: cells });
  const docOf = (...rows: unknown[]) => ({ type: 'doc', content: [{ type: 'table', content: rows }] });

  it('끝에 행·열을 더하고, 너비를 정한 표는 새 열도 너비를 갖는다', async () => {
    const { columnWidths } = await import('./tableResize');
    const ed = await open(docOf(row([cellW('a', [100]), cellW('b', [200])]), row([cellW('합침', [100, 200])])));
    at(ed, 'a');
    ed.commands.insertTableColumn('after');
    expect(columnWidths(ed.state.doc.child(0))).toEqual([100, 120, 200]);
    // 합친 칸도 같은 너비를 적는다
    expect(ed.state.doc.child(0).child(1).child(0).attrs).toMatchObject({ colspan: 3, colwidth: [100, 120, 200] });
    (ed.view.dom.querySelector('.sn-table-add-row') as HTMLElement).click();
    expect(ed.state.doc.child(0).childCount).toBe(3);
    (ed.view.dom.querySelector('.sn-table-add-col') as HTMLElement).click();
    expect(columnWidths(ed.state.doc.child(0))).toEqual([100, 120, 200, 120]);
    ed.destroy();
  });

  it('너비·높이를 바꾸고 처음대로 돌리고, HTML로 오가도 남는다', async () => {
    const { columnWidths } = await import('./tableResize');
    const ed = await open(docOf(row([cellW('a', [100]), cellW('b', [200])], { rowHeight: 80 })));
    at(ed, 'b');
    const html = ed.getHTML();
    const ed2 = await open(html);
    expect(columnWidths(ed2.state.doc.child(0))).toEqual([100, 200]);
    expect(ed2.state.doc.child(0).child(0).attrs.rowHeight).toBe(80);
    ed2.destroy();
    ed.commands.stepColumnWidth(-5000);
    expect(columnWidths(ed.state.doc.child(0))[1]).toBe(40);
    ed.commands.resetTableSize();
    expect(columnWidths(ed.state.doc.child(0))).toEqual([0, 0]);
    expect(ed.state.doc.child(0).child(0).attrs.rowHeight).toBeNull();
    expect([...ed.view.dom.querySelectorAll('col')].map((c) => c.style.width)).toEqual(['', '']);
    ed.commands.undo();
    expect(columnWidths(ed.state.doc.child(0))[0]).toBe(100);
    ed.destroy();
  });

  it('높이를 정한 행을 다시 끌다 취소해도 정한 높이로 보인다', async () => {
    const { resizeKey } = await import('./tableResize');
    const ed = await open(docOf(row([cellW('a', null)], { rowHeight: 77 })));
    const tr = () => ed.view.dom.querySelector('tr')!;
    ed.view.dispatch(ed.state.tr.setMeta(resizeKey, { pos: 1, height: 120 }));
    expect(tr().getAttribute('style')).toContain('120px');
    ed.view.dispatch(ed.state.tr.setMeta(resizeKey, null));
    expect(tr().style.height).toBe('77px');
    expect(tr().getAttribute('style')).not.toContain('120px');
    ed.destroy();
  });

  it('잘못된 행 높이는 버린다', async () => {
    const { safeDoc } = await import('../core/safeDoc');
    const bad = safeDoc(docOf(row([cellW('a', null)], { rowHeight: '10;color:red' }))) as { content: { content: { attrs: unknown }[] }[] };
    expect(bad.content[0].content[0].attrs).toEqual({ rowHeight: null });
  });
});
