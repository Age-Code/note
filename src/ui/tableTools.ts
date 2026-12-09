/**
 * 표 정렬·필터.
 * - 정렬: 커서가 있는 열 기준으로 행 순서를 실제로 바꾼다(되돌리기 가능). 머리글 행은 위에 그대로 둔다.
 * - 필터: 보기만 바꾼다(노트 내용은 그대로). 그 열에 찾는 글이 든 행만 보이고, 다른 기기·인쇄에는 영향이 없다.
 */
import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { selectedRect, isInTable, TableMap } from '@tiptap/pm/tables';

export interface TableFilter {
  /** 표 시작 위치 (문서가 바뀌면 따라 옮긴다) */
  pos: number;
  col: number;
  text: string;
}

export const tableFilterKey = new PluginKey<TableFilter | null>('tableFilter');

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    tableTools: {
      sortTableByColumn: (dir: 'asc' | 'desc') => ReturnType;
      filterTableColumn: (text: string | null) => ReturnType;
    };
  }
}

const isHeaderRow = (row: PMNode) => row.childCount > 0 && Array.from({ length: row.childCount }, (_, i) => row.child(i)).every((c) => c.type.name === 'tableHeader');

/** 비교: 둘 다 숫자(쉼표·%·원 등 허용)면 숫자로, 아니면 한국어 순서. 빈 칸은 늘 뒤로 */
const NUM = /^[-+]?[\d,]*\.?\d+\s*(%|원|개|명|건|kg|g|km|m|cm|h|분|초)?$/i;
function toNum(s: string): number | null {
  const t = s.trim();
  if (!NUM.test(t)) return null;
  const n = Number(t.replace(/[^\d.+-]/g, ''));
  return Number.isFinite(n) ? n : null;
}
const DATE = /^(\d{4})[-./년\s]+(\d{1,2})[-./월\s]+(\d{1,2})일?$/;
function toDate(s: string): number | null {
  const m = DATE.exec(s.trim());
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
}
export function compareCells(a: string, b: string): number {
  const ea = !a.trim();
  const eb = !b.trim();
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
  const na = toNum(a);
  const nb = toNum(b);
  if (na != null && nb != null) return na - nb;
  const da = toDate(a);
  const db = toDate(b);
  if (da != null && db != null) return da - db;
  return a.localeCompare(b, 'ko', { numeric: true, sensitivity: 'base' });
}

/** 열 col(표 격자 기준)에 있는 칸의 글. 합친 칸 때문에 없으면 '' */
function cellTextAt(row: PMNode, col: number): string {
  let x = 0;
  for (let i = 0; i < row.childCount; i++) {
    const c = row.child(i);
    const span = Number(c.attrs.colspan) || 1;
    if (col >= x && col < x + span) return c.textContent;
    x += span;
  }
  return '';
}

/** 행을 정렬한 새 표. 세로로 합친 칸이 있으면 null (행을 옮기면 모양이 깨진다) */
export function sortedTable(table: PMNode, col: number, dir: 'asc' | 'desc'): PMNode | null {
  return sortTable(table, col, dir)?.table ?? null;
}

/** 정렬한 표와, 옛 행 번호 → 새 행 번호 */
export function sortTable(table: PMNode, col: number, dir: 'asc' | 'desc'): { table: PMNode; order: number[] } | null {
  const rows: PMNode[] = [];
  table.forEach((r) => rows.push(r));
  for (const r of rows) for (let i = 0; i < r.childCount; i++) if ((Number(r.child(i).attrs.rowspan) || 1) > 1) return null;
  let head = 0;
  while (head < rows.length && isHeaderRow(rows[head])) head++;
  const body = rows.slice(head).map((r, i) => ({ r, i, t: cellTextAt(r, col) }));
  body.sort((a, b) => {
    const c = compareCells(a.t, b.t);
    // 빈 칸은 방향과 상관없이 뒤로
    if (!a.t.trim() || !b.t.trim()) return c || a.i - b.i;
    return (dir === 'asc' ? c : -c) || a.i - b.i;
  });
  const order: number[] = rows.map((_, i) => i);
  body.forEach((x, newIdx) => { order[head + x.i] = head + newIdx; });
  return { table: table.type.create(table.attrs, [...rows.slice(0, head), ...body.map((x) => x.r)], table.marks), order };
}

function currentTable(state: EditorState): { pos: number; node: PMNode; col: number; row: number } | null {
  if (!isInTable(state)) return null;
  const rect = selectedRect(state);
  return { pos: rect.tableStart - 1, node: rect.table, col: rect.left, row: rect.top };
}

/** 커서가 표 안에 있나 */
export const inTable = (state: EditorState) => isInTable(state);

export function activeTableFilter(state: EditorState): TableFilter | null {
  return tableFilterKey.getState(state) ?? null;
}

/** 커서가 있는 표에 필터가 걸려 있나 */
export function currentTableFiltered(state: EditorState): TableFilter | null {
  const f = activeTableFilter(state);
  const t = currentTable(state);
  return f && t && f.pos === t.pos ? f : null;
}

function filterDecorations(doc: PMNode, f: TableFilter | null): DecorationSet {
  if (!f) return DecorationSet.empty;
  const table = doc.nodeAt(f.pos);
  if (!table || table.type.name !== 'table') return DecorationSet.empty;
  const needle = f.text.toLocaleLowerCase();
  const decos: Decoration[] = [Decoration.node(f.pos, f.pos + table.nodeSize, { class: 'sn-table-filtered', 'data-filter': f.text })];
  let p = f.pos + 1;
  table.forEach((row) => {
    if (!isHeaderRow(row) && !cellTextAt(row, f.col).toLocaleLowerCase().includes(needle)) {
      decos.push(Decoration.node(p, p + row.nodeSize, { class: 'sn-row-hidden' }));
    }
    p += row.nodeSize;
  });
  return DecorationSet.create(doc, decos);
}

export const TableTools = Extension.create({
  name: 'tableTools',
  addCommands() {
    return {
      sortTableByColumn: (dir) => ({ state, dispatch }) => {
        const t = currentTable(state);
        if (!t) return false;
        const sorted = sortTable(t.node, t.col, dir);
        if (!sorted) return false;
        if (dispatch) {
          const tr = state.tr.replaceWith(t.pos, t.pos + t.node.nodeSize, sorted.table);
          // 커서를 같은 행(옮겨 간 자리)·같은 열 칸에 다시 둔다 (표 편집 줄이 그대로 남게)
          const table = tr.doc.nodeAt(t.pos);
          if (table) {
            const map = TableMap.get(table);
            const row = Math.min(sorted.order[t.row] ?? t.row, map.height - 1);
            const cell = map.positionAt(row, Math.min(t.col, map.width - 1), table);
            tr.setSelection(TextSelection.near(tr.doc.resolve(t.pos + 1 + cell + 1)));
          }
          dispatch(tr.scrollIntoView());
        }
        return true;
      },
      filterTableColumn: (text) => ({ state, dispatch }) => {
        if (text == null || !text.trim()) {
          if (dispatch) dispatch(state.tr.setMeta(tableFilterKey, null));
          return true;
        }
        const t = currentTable(state);
        if (!t) return false;
        if (dispatch) dispatch(state.tr.setMeta(tableFilterKey, { pos: t.pos, col: t.col, text: text.trim() }));
        return true;
      },
    };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin<TableFilter | null>({
        key: tableFilterKey,
        state: {
          init: () => null,
          apply(tr: Transaction, value) {
            const meta = tr.getMeta(tableFilterKey) as TableFilter | null | undefined;
            if (meta !== undefined) return meta;
            if (!value || !tr.docChanged) return value;
            const m = tr.mapping.mapResult(value.pos, 1);
            if (m.deleted) return null;
            const n = tr.doc.nodeAt(m.pos);
            return n?.type.name === 'table' ? { ...value, pos: m.pos } : null;
          },
        },
        props: {
          decorations(state) {
            return filterDecorations(state.doc, tableFilterKey.getState(state) ?? null);
          },
        },
      }),
    ];
  },
});
