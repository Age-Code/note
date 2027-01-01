/**
 * 표 칸 더하기와 크기 조절 (웹·데스크톱·휴대폰 편집기가 같이 쓴다).
 * - 열 너비: 칸의 colwidth(px). 처음 조절할 때 모든 열의 지금 너비를 적어, 끄는 경계가 손가락·마우스를 그대로 따라온다.
 * - 행 높이: 행의 rowHeight(px). 글이 더 많으면 그만큼 늘어난다(최소 높이).
 * - 마우스는 칸 경계를 끌고, 손가락은 커서가 있는 칸의 오른쪽·아래 손잡이를 끈다.
 * - 표 오른쪽·아래의 + 는 맨 끝에 열·행을 더한다.
 * prosemirror-tables의 columnResizing은 마우스만 되고 행 높이가 없으며, 한 열을 끌면 다른 열까지 움직여서 쓰지 않는다.
 */
import { Extension } from '@tiptap/core';
import { TableKit, TableView } from '@tiptap/extension-table';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { addColumn, addRow, isInTable, selectedRect, TableMap } from '@tiptap/pm/tables';
import { Decoration, DecorationSet, type EditorView, type ViewMutationRecord } from '@tiptap/pm/view';
import { MAX_ROW_HEIGHT, MIN_COL_WIDTH, MIN_ROW_HEIGHT, validRowHeight } from '../core/tableSize';

const CELL_MIN = 72;
/** 너비를 정한 표에 새로 넣는 열의 너비 */
const NEW_COL_WIDTH = 120;
/** 마우스가 경계로 치는 거리(px) */
const EDGE = 5;

const clampW = (w: number) => Math.round(Math.max(MIN_COL_WIDTH, w));
const clampH = (h: number) => Math.round(Math.min(MAX_ROW_HEIGHT, Math.max(MIN_ROW_HEIGHT, h)));

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    tableResize: {
      /** 열 더하기. end: 표 맨 오른쪽 */
      insertTableColumn: (where: 'before' | 'after' | 'end') => ReturnType;
      /** 표 맨 아래에 행 더하기 */
      appendTableRow: () => ReturnType;
      /** 커서가 있는 열을 by(px)만큼 넓히거나 좁힌다 */
      stepColumnWidth: (by: number) => ReturnType;
      /** 커서가 있는 행을 by(px)만큼 높이거나 낮춘다 */
      stepRowHeight: (by: number) => ReturnType;
      /** 정한 너비·높이를 모두 지운다 (열은 같은 너비로 화면에 맞춤) */
      resetTableSize: () => ReturnType;
    };
  }
}

// ── 문서 바꾸기 ─────────────────────────────────────

interface TableAt { pos: number; node: PMNode }

function tableAt(doc: PMNode, pos: number): TableAt | null {
  const node = pos >= 0 && pos < doc.content.size ? doc.nodeAt(pos) : null;
  return node?.type.name === 'table' ? { pos, node } : null;
}

/** 열마다 정한 너비 (없으면 0) */
export function columnWidths(table: PMNode): number[] {
  const map = TableMap.get(table);
  const out = new Array<number>(map.width).fill(0);
  for (let row = 0; row < map.height; row++) {
    for (let col = 0; col < map.width; col++) {
      if (out[col]) continue;
      const rel = map.map[row * map.width + col];
      const w = table.nodeAt(rel)?.attrs.colwidth as number[] | null | undefined;
      out[col] = Number(w?.[col - map.colCount(rel)]) || 0;
    }
  }
  return out;
}

/** 모든 칸에 열 너비를 적는다 (0이면 그 열은 정하지 않음) */
export function setColumnWidths(tr: Transaction, pos: number, widths: number[]): Transaction {
  const t = tableAt(tr.doc, pos);
  if (!t) return tr;
  const map = TableMap.get(t.node);
  for (const rel of new Set(map.map)) {
    const cell = t.node.nodeAt(rel);
    if (!cell) continue;
    const left = map.colCount(rel);
    const own = Array.from({ length: Number(cell.attrs.colspan) || 1 }, (_, i) => widths[left + i] || 0);
    const next = own.some(Boolean) ? own : null;
    if (JSON.stringify(next) !== JSON.stringify(cell.attrs.colwidth ?? null)) tr.setNodeMarkup(pos + 1 + rel, undefined, { ...cell.attrs, colwidth: next });
  }
  return tr;
}

const rowPosOf = (t: TableAt, row: number): number => {
  let p = t.pos + 1;
  for (let i = 0; i < row; i++) p += t.node.child(i).nodeSize;
  return p;
};

function insertColumnAt(tr: Transaction, t: TableAt, col: number): Transaction {
  const widths = columnWidths(t.node);
  addColumn(tr, { map: TableMap.get(t.node), tableStart: t.pos + 1, table: t.node, left: 0, top: 0, right: 0, bottom: 0 }, col);
  // 모든 열의 너비를 정해 둔 표는 새 열도 정한다 (안 그러면 좁은 칸이 되거나 표 전체가 다시 늘어난다)
  if (widths.every(Boolean)) setColumnWidths(tr, t.pos, [...widths.slice(0, col), NEW_COL_WIDTH, ...widths.slice(col)]);
  return tr;
}

function cursorTo(tr: Transaction, pos: number, row: number, col: number): Transaction {
  const t = tableAt(tr.doc, pos);
  if (!t) return tr;
  const map = TableMap.get(t.node);
  const rel = map.map[Math.min(row, map.height - 1) * map.width + Math.min(col, map.width - 1)];
  return tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1 + rel + 1)));
}

function appendTo(state: EditorState, pos: number, what: 'row' | 'col'): Transaction | null {
  const t = tableAt(state.doc, pos);
  if (!t) return null;
  const map = TableMap.get(t.node);
  const sel = isInTable(state) ? selectedRect(state) : null;
  const here = sel && sel.tableStart - 1 === pos ? sel : null;
  const tr = state.tr;
  if (what === 'col') {
    insertColumnAt(tr, t, map.width);
    return cursorTo(tr, pos, here?.top ?? 0, map.width);
  }
  addRow(tr, { map, tableStart: pos + 1, table: t.node, left: 0, top: 0, right: 0, bottom: 0 }, map.height);
  return cursorTo(tr, pos, map.height, here?.left ?? 0);
}

// ── 화면에서 재기 ───────────────────────────────────

const cellDom = (view: EditorView, t: TableAt, rel: number) => view.nodeDOM(t.pos + 1 + rel) as HTMLElement | null;

/** 화면에 그려진 열 너비. 합치지 않은 칸을 먼저 쓰고, 없으면 합친 칸을 나눠 센다 */
function measureColumns(view: EditorView, t: TableAt): number[] {
  const map = TableMap.get(t.node);
  const out = new Array<number>(map.width).fill(0);
  const rough = new Array<number>(map.width).fill(0);
  for (const rel of new Set(map.map)) {
    const w = cellDom(view, t, rel)?.getBoundingClientRect().width ?? 0;
    if (!w) continue; // 거른 행
    const { left, right } = map.findCell(rel);
    if (right - left === 1) out[left] ||= w;
    else for (let c = left; c < right; c++) rough[c] ||= w / (right - left);
  }
  const set = columnWidths(t.node);
  return out.map((w, i) => clampW(w || rough[i] || set[i] || NEW_COL_WIDTH));
}

const measureRow = (view: EditorView, t: TableAt, row: number): number =>
  (view.nodeDOM(rowPosOf(t, row)) as HTMLElement | null)?.getBoundingClientRect().height || MIN_ROW_HEIGHT;

// ── 표 그리기 ───────────────────────────────────────

const views = new WeakMap<Node, NoteTableView>();

/** 가로로 넘기는 칸(.tableWrapper)과, 그 바깥의 행·열 더하기 단추 */
export class NoteTableView extends TableView {
  readonly scroller: HTMLDivElement;

  constructor(node: PMNode, cellMinWidth: number, view?: EditorView, attrs: Record<string, unknown> = {}) {
    super(node, cellMinWidth, view, attrs);
    this.scroller = this.dom;
    const box = document.createElement('div');
    box.className = 'sn-table';
    box.append(this.scroller);
    if (view) box.append(this.adder(view, 'col', '오른쪽 끝에 열 추가'), this.adder(view, 'row', '맨 아래에 행 추가'));
    this.dom = box;
    views.set(box, this);
    this.showWidths(columnWidths(node));
  }

  private adder(view: EditorView, what: 'row' | 'col', label: string): HTMLElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `sn-table-add sn-table-add-${what}`;
    b.contentEditable = 'false';
    b.tabIndex = -1;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.textContent = '+';
    b.addEventListener('mousedown', (e) => e.preventDefault()); // 커서를 빼앗지 않게
    b.addEventListener('click', (e) => {
      e.preventDefault();
      const pos = tablePosOf(view, this.dom);
      const tr = view.editable && pos != null ? appendTo(view.state, pos, what) : null;
      if (!tr) return;
      view.dispatch(tr.scrollIntoView());
      view.focus();
    });
    return b;
  }

  /** 열 너비를 화면에만 보인다 (끄는 동안에도 쓴다) */
  showWidths(widths: number[]) {
    const total = widths.reduce((s, w) => s + (w || this.cellMinWidth), 0);
    const fixed = widths.length > 0 && widths.every(Boolean);
    Array.from(this.colgroup.children).forEach((c, i) => {
      // Tiptap은 너비를 지울 때 옛 너비를, 정할 때 옛 최소 너비를 남긴다
      const st = (c as HTMLElement).style;
      st.width = widths[i] ? `${widths[i]}px` : '';
      st.minWidth = widths[i] ? '' : `${this.cellMinWidth}px`;
    });
    this.table.style.width = fixed ? `${total}px` : '';
    this.table.style.minWidth = fixed ? '' : `${total}px`;
    this.dom.style.width = fixed ? `${total + 1}px` : ''; // 오른쪽 끝 테두리까지
  }

  override update(node: PMNode): boolean {
    if (!super.update(node)) return false;
    this.showWidths(columnWidths(node));
    return true;
  }

  stopEvent(e: Event): boolean {
    return !!(e.target as HTMLElement | null)?.closest?.('.sn-table-add');
  }

  override ignoreMutation(m: ViewMutationRecord): boolean {
    if (m.type !== 'selection' && !this.contentDOM.contains(m.target)) return true;
    return super.ignoreMutation(m);
  }
}

function tablePosOf(view: EditorView, dom: HTMLElement): number | null {
  const body = dom.querySelector('tbody');
  if (!body || !view.dom.contains(dom)) return null;
  const pos = view.posAtDOM(body, 0) - 1;
  return tableAt(view.state.doc, pos) ? pos : null;
}

/** 모든 편집기가 쓰는 표 확장 */
export const NoteTableKit = TableKit.configure({ table: { resizable: false, renderWrapper: true, cellMinWidth: CELL_MIN, View: NoteTableView } });

// ── 끌어서 크기 바꾸기 ──────────────────────────────

/** 잡은 경계: 열 index의 오른쪽 또는 행 index의 아래쪽 */
interface Edge { kind: 'col' | 'row'; table: TableAt; index: number }

/** 마우스 아래의 칸 경계 */
function edgeAt(view: EditorView, e: MouseEvent): Edge | null {
  const el = (e.target as HTMLElement | null)?.closest?.('td, th') as HTMLElement | null;
  if (!el || !view.dom.contains(el)) return null;
  const cellPos = view.posAtDOM(el, 0) - 1;
  if (cellPos < 0) return null;
  const $cell = view.state.doc.resolve(cellPos);
  if ($cell.depth < 2 || $cell.node(-1).type.name !== 'table') return null;
  const table: TableAt = { pos: $cell.before(-1), node: $cell.node(-1) };
  const rect = TableMap.get(table.node).findCell(cellPos - table.pos - 1);
  const r = el.getBoundingClientRect();
  if (r.right - e.clientX <= EDGE) return { kind: 'col', table, index: rect.right - 1 };
  if (e.clientX - r.left <= EDGE && rect.left > 0) return { kind: 'col', table, index: rect.left - 1 };
  if (r.bottom - e.clientY <= EDGE) return { kind: 'row', table, index: rect.bottom - 1 };
  if (e.clientY - r.top <= EDGE && rect.top > 0) return { kind: 'row', table, index: rect.top - 1 };
  return null;
}

interface RowPreview { pos: number; height: number }
export const resizeKey = new PluginKey<RowPreview | null>('tableResize');

class Resizer {
  private guide = document.createElement('div');
  private grips: Record<'col' | 'row', HTMLDivElement>;
  /** 손잡이를 담는 칸. 글 쓰는 칸(contenteditable) 안에 두면 휴대폰 자판의 입력과 얽힐 수 있어 바깥에 둔다 */
  private layer = document.createElement('div');
  private active: HTMLElement | null = null;
  private onScroll = () => this.place();
  private stop: (() => void) | null = null;
  private frame = 0;
  private ro: ResizeObserver | null = null;

  constructor(private view: EditorView) {
    this.guide.className = 'sn-table-guide';
    this.grips = { col: this.grip('col'), row: this.grip('row') };
    this.layer.className = 'sn-table-grips';
    this.layer.append(this.grips.col, this.grips.row);
    view.dom.addEventListener('scroll', this.onScroll, true); // 표를 가로로 넘길 때
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(() => this.schedule());
      this.ro.observe(view.dom);
    }
    this.schedule();
  }

  get dragging() { return !!this.stop; }

  private grip(kind: 'col' | 'row') {
    const g = document.createElement('div');
    g.className = `sn-table-grip sn-table-grip-${kind}`;
    g.setAttribute('aria-hidden', 'true');
    // 자판이 내려가거나 화면이 밀리지 않게
    g.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
    g.addEventListener('mousedown', (e) => e.preventDefault());
    g.addEventListener('pointerdown', (e) => {
      const edge = this.cursorEdge(kind);
      if (edge && e.button === 0) { e.preventDefault(); this.start(edge, e); }
    });
    return g;
  }

  private cursorEdge(kind: 'col' | 'row'): Edge | null {
    if (!this.view.editable || !isInTable(this.view.state)) return null;
    const r = selectedRect(this.view.state);
    return { kind, table: { pos: r.tableStart - 1, node: r.table }, index: (kind === 'col' ? r.right : r.bottom) - 1 };
  }

  private tableView = (pos: number) => { const d = this.view.nodeDOM(pos); return (d && views.get(d)) || null; };

  /** 경계 위의 안내선과 마우스 모양 */
  mark(edge: Edge | null) {
    const root = this.view.dom.ownerDocument.documentElement;
    const tv = edge && this.tableView(edge.table.pos);
    if (!edge || !tv) { delete root.dataset.tableResize; this.guide.remove(); return; }
    root.dataset.tableResize = edge.kind;
    const box = tv.scroller.getBoundingClientRect();
    const t = tv.table.getBoundingClientRect();
    const g = this.guide.style;
    if (this.guide.parentNode !== tv.scroller) tv.scroller.append(this.guide);
    if (edge.kind === 'col') {
      const cols = measureColumns(this.view, edge.table).slice(0, edge.index + 1).reduce((a, b) => a + b, 0);
      Object.assign(g, { left: `${Math.min(cols, t.width) - 2}px`, top: '0', width: '2px', height: `${t.height}px` });
    } else {
      const row = this.view.nodeDOM(rowPosOf(edge.table, edge.index)) as HTMLElement | null;
      const bottom = (row?.getBoundingClientRect().bottom ?? t.bottom) - box.top;
      Object.assign(g, { left: '0', top: `${Math.min(bottom, t.height) - 2}px`, width: `${t.width}px`, height: '2px' });
    }
  }

  start(edge: Edge, e: PointerEvent) {
    this.stop?.();
    const { view } = this;
    const win = view.dom.ownerDocument.defaultView ?? window;
    const { table, kind, index } = edge;
    const tv = this.tableView(table.pos);
    if (!tv) return;
    const widths = measureColumns(view, table);
    const height = measureRow(view, table, index * Number(kind === 'row'));
    const from = kind === 'col' ? e.clientX : e.clientY;
    const scroll0 = tv.scroller.scrollLeft;
    let size: number | null = null;
    let pending = 0;
    this.mark(edge);
    const show = () => {
      pending = 0;
      const now = tableAt(view.state.doc, table.pos);
      if (size == null || !now || !sameShape(now.node, table.node)) return;
      if (kind === 'col') this.tableView(table.pos)?.showWidths(widths.map((w, i) => (i === index ? size! : w)));
      else view.dispatch(view.state.tr.setMeta(resizeKey, { pos: rowPosOf(now, index), height: size }).setMeta('addToHistory', false));
      this.mark({ ...edge, table: now });
      this.place();
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      const d = (kind === 'col' ? ev.clientX + tv.scroller.scrollLeft - scroll0 : ev.clientY) - from;
      if (size == null && Math.abs(d) < 3) return; // 누르기만 한 것
      size = kind === 'col' ? clampW(widths[index] + d) : clampH(height + d);
      pending ||= win.requestAnimationFrame(show);
    };
    const end = (commit: boolean) => {
      this.stop = null;
      win.removeEventListener('pointermove', move);
      win.removeEventListener('pointerup', up);
      win.removeEventListener('pointercancel', cancel);
      win.removeEventListener('keydown', esc, true);
      if (pending) win.cancelAnimationFrame(pending);
      this.mark(null);
      const now = tableAt(view.state.doc, table.pos);
      const tr = view.state.tr;
      if (kind === 'row') tr.setMeta(resizeKey, null);
      // 끄는 동안 다른 기기의 글이 들어와 표 모양이 바뀌었으면 적지 않는다
      if (commit && size != null && now && sameShape(now.node, table.node)) {
        if (kind === 'col') setColumnWidths(tr, now.pos, widths.map((w, i) => (i === index ? size! : w)));
        else if (now.node.child(index).attrs.rowHeight !== size) tr.setNodeAttribute(rowPosOf(now, index), 'rowHeight', size);
      }
      if (tr.docChanged || kind === 'row') view.dispatch(tr);
      if (!tr.docChanged && now) this.tableView(now.pos)?.showWidths(columnWidths(now.node));
      this.schedule();
    };
    const up = (ev: PointerEvent) => { if (ev.pointerId === e.pointerId) { move(ev); end(true); } };
    const cancel = (ev: PointerEvent) => { if (ev.pointerId === e.pointerId) end(false); };
    const esc = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); end(false); } };
    win.addEventListener('pointermove', move);
    win.addEventListener('pointerup', up);
    win.addEventListener('pointercancel', cancel);
    win.addEventListener('keydown', esc, true);
    this.stop = () => end(false);
  }

  schedule() { this.frame ||= requestAnimationFrame(() => { this.frame = 0; this.place(); }); }

  /** 손잡이를 커서가 있는 칸의 오른쪽·아래 경계에 놓는다 (손가락으로 쓰는 화면에서만 보임: index.css) */
  private place() {
    const view = this.view;
    if (view.isDestroyed) return;
    const edge = this.cursorEdge('col');
    const tv = edge && this.tableView(edge.table.pos);
    const map = edge && TableMap.get(edge.table.node);
    const r = edge && selectedRect(view.state);
    const cell = edge && map && r ? cellDom(view, edge.table, map.map[(r.bottom - 1) * map.width + r.right - 1]) : null;
    if (!tv || !cell) { this.layer.remove(); this.active?.classList.remove('sn-table-active'); this.active = null; return; }
    const box = tv.scroller.getBoundingClientRect();
    const c = cell.getBoundingClientRect();
    const t = tv.table.getBoundingClientRect();
    const x = c.left - t.left;
    const y = c.top - box.top;
    if (tv.dom !== this.active) { this.active?.classList.remove('sn-table-active'); tv.dom.classList.add('sn-table-active'); this.active = tv.dom; }
    const host = view.dom.parentElement;
    if (host && this.layer.parentElement !== host) host.append(this.layer);
    const o = this.layer.getBoundingClientRect();
    const right = Math.min(x + c.width, t.width - 7) + t.left;
    const mid = x + c.width / 2 + t.left;
    const seen = (at: number) => at >= box.left && at <= box.right + 1; // 가로로 넘겨 가려진 경계
    this.grips.col.hidden = !seen(right);
    this.grips.row.hidden = !seen(mid);
    Object.assign(this.grips.col.style, { left: `${right - o.left}px`, top: `${c.top + c.height / 2 - o.top}px` });
    Object.assign(this.grips.row.style, { left: `${mid - o.left}px`, top: `${Math.min(y + c.height, t.height - 7) + box.top - o.top}px` });
  }

  update() { if (!this.dragging) this.schedule(); }

  destroy() {
    this.ro?.disconnect();
    if (this.frame) cancelAnimationFrame(this.frame);
    this.stop = null;
    this.mark(null);
    this.view.dom.removeEventListener('scroll', this.onScroll, true);
    this.layer.remove();
  }
}

const sameShape = (a: PMNode, b: PMNode) => {
  const x = TableMap.get(a), y = TableMap.get(b);
  return x.width === y.width && x.height === y.height;
};

export const TableResize = Extension.create({
  name: 'tableResize',
  // 표의 칸 고르기(tableEditing)보다 먼저 마우스를 받는다
  priority: 1000,
  addGlobalAttributes() {
    return [{
      types: ['tableRow'],
      attributes: {
        rowHeight: {
          default: null,
          parseHTML: (el: HTMLElement) => validRowHeight(Number(el.getAttribute('data-row-height'))),
          renderHTML: (a: Record<string, unknown>) => {
            const h = validRowHeight(a.rowHeight);
            return h ? { 'data-row-height': String(h), style: `height: ${h}px` } : {};
          },
        },
      },
    }];
  },
  addCommands() {
    const here = (state: EditorState) => (isInTable(state) ? selectedRect(state) : null);
    return {
      insertTableColumn: (where) => ({ state, tr, dispatch }) => {
        const r = here(state);
        if (!r) return false;
        if (dispatch) {
          const col = where === 'before' ? r.left : where === 'after' ? r.right : r.map.width;
          insertColumnAt(tr, { pos: r.tableStart - 1, node: r.table }, col);
        }
        return true;
      },
      appendTableRow: () => ({ state, tr, dispatch }) => {
        const r = here(state);
        if (!r) return false;
        if (dispatch) addRow(tr, r, r.map.height);
        return true;
      },
      stepColumnWidth: (by) => ({ state, tr, dispatch, view }) => {
        const r = here(state);
        if (!r) return false;
        const t = { pos: r.tableStart - 1, node: r.table };
        if (dispatch) setColumnWidths(tr, t.pos, measureColumns(view, t).map((w, i) => (i >= r.left && i < r.right ? clampW(w + by) : w)));
        return true;
      },
      stepRowHeight: (by) => ({ state, tr, dispatch, view }) => {
        const r = here(state);
        if (!r) return false;
        const t = { pos: r.tableStart - 1, node: r.table };
        if (dispatch) for (let i = r.top; i < r.bottom; i++) tr.setNodeAttribute(rowPosOf(t, i), 'rowHeight', clampH(measureRow(view, t, i) + by));
        return true;
      },
      resetTableSize: () => ({ state, tr, dispatch }) => {
        const r = here(state);
        if (!r) return false;
        if (dispatch) {
          const t = { pos: r.tableStart - 1, node: r.table };
          setColumnWidths(tr, t.pos, []);
          for (let i = 0; i < t.node.childCount; i++) if (t.node.child(i).attrs.rowHeight) tr.setNodeAttribute(rowPosOf(t, i), 'rowHeight', null);
        }
        return true;
      },
    };
  },
  addProseMirrorPlugins() {
    let resizer: Resizer | null = null;
    return [
      new Plugin<RowPreview | null>({
        key: resizeKey,
        state: {
          init: () => null,
          apply(tr, value) {
            const meta = tr.getMeta(resizeKey) as RowPreview | null | undefined;
            if (meta !== undefined) return meta;
            return value && tr.docChanged ? { ...value, pos: tr.mapping.map(value.pos) } : value;
          },
        },
        props: {
          // height를 바로 쓰면 걷힐 때 행에 정해 둔 height까지 지워진다
          decorations(state) {
            const p = resizeKey.getState(state);
            const row = p && p.pos < state.doc.content.size ? state.doc.nodeAt(p.pos) : null;
            return p && row?.type.name === 'tableRow' ? DecorationSet.create(state.doc, [Decoration.node(p.pos, p.pos + row.nodeSize, { class: 'sn-row-sizing', style: `--sn-row-h: ${p.height}px` })]) : null;
          },
          handleDOMEvents: {
            pointermove(view, e) {
              if (resizer && !resizer.dragging && e.pointerType === 'mouse') resizer.mark(view.editable && !e.buttons ? edgeAt(view, e) : null);
              return false;
            },
            pointerleave() {
              if (resizer && !resizer.dragging) resizer.mark(null);
              return false;
            },
            pointerdown(view, e) {
              if (!resizer || !view.editable || e.button !== 0 || e.pointerType !== 'mouse') return false;
              const edge = edgeAt(view, e);
              if (edge) resizer.start(edge, e);
              return !!edge;
            },
            mousedown(_view, e) {
              if (!resizer?.dragging) return false;
              e.preventDefault(); // 칸 고르기를 시작하지 않게
              return true;
            },
          },
        },
        view(view) {
          const r = (resizer = new Resizer(view));
          return { update: () => r.update(), destroy: () => { r.destroy(); if (resizer === r) resizer = null; } };
        },
      }),
    ];
  },
});
