/**
 * ENEX 가져오기·내보내기 — 구현 명세 ① §5(ENML)·§6(ENEX).
 * 앱 안의 본문은 에디터 JSON이라, 가져올 때 ENML → JSON, 내보낼 때 JSON → ENML로 바꾼다.
 * 가져올 때는 아래 허용 목록에 있는 요소만 노드로 옮기므로 script·iframe·on* 속성 같은 것은 자연히 버려진다.
 * 브라우저의 DOMParser를 쓴다(테스트는 jsdom).
 */
import { MIN_COL_WIDTH, validRowHeight } from './tableSize';
import { noteTitle } from './diary';
import { safeColor, safeFont, safeSize } from './color';
import { ATTACHMENT_NODE, IMAGE_NODE, cleanFileName, guessMime, isImageMime, md5Bytes } from './files';
import type { NoteAttributes } from './types';

// ───────────────────────── 공통 ─────────────────────────

type Mark = { type: string; attrs?: Record<string, unknown> };
export interface PMNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PMNode[];
  text?: string;
  marks?: Mark[];
}

export interface EnexResource {
  hash: string;
  mime: string;
  data: Uint8Array;
  fileName: string;
  width?: number;
  height?: number;
}

/** Evernote 작업(v10 ENEX의 <task>). 본문에는 작업 묶음 자리(--en-task-group)만 있고 작업은 노트 끝에 따로 있다 */
export interface EnexTask {
  title: string;
  done: boolean;
  /** 끝낸 시각 (done일 때) */
  completed?: number;
  due?: number;
  /** 날짜만 정한 마감: 마감은 이 기기 시간대의 그날 0시 */
  dueAllDay: boolean;
  flagged: boolean;
  remindAt?: number;
  created?: number;
  updated?: number;
  /** 본문의 작업 묶음 id (없거나 본문에 없는 묶음이면 노트 맨 위에 놓는다) */
  group: string;
  sortWeight: string;
}

/** 본문 안 Evernote 작업 묶음 자리. 가져올 때 noteTask 줄들로 바꾸고 문서에 남기지 않는다 */
export const ENEX_TASK_GROUP = 'enexTaskGroup';

export interface EnexNote {
  title: string;
  created?: number;
  updated?: number;
  tags: string[];
  attributes: NoteAttributes;
  content: PMNode;
  resources: EnexResource[];
  tasks: EnexTask[];
}

export class EnexError extends Error {}

/** 20261206T231808Z ↔ ms */
export function parseEnexDate(s: string | null | undefined): number | undefined {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec((s ?? '').trim());
  if (!m) return undefined;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
}
export function formatEnexDate(t: number): string {
  return new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode(...bytes.subarray(i, i + CH));
  // ENEX 관례대로 76자마다 줄바꿈
  return btoa(s).replace(/(.{76})/g, '$1\n');
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// XML 1.0에서 쓸 수 없는 문자
// eslint-disable-next-line no-control-regex
const xmlSafe = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '');
const LINK_OK = /^(https?:|mailto:|tel:)/i;

// ───────────────────────── ENML → 에디터 JSON ─────────────────────────

const BLOCK_TAGS = new Set([
  'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'hr', 'table', 'en-media', 'img',
  'address', 'section', 'article', 'center', 'dl', 'dt', 'dd', 'figure', 'header', 'footer', 'aside', 'nav', 'main', 'en-note', 'body',
]);
const SKIP_TAGS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'select', 'textarea', 'head', 'title', 'meta', 'link', 'svg', 'math', 'canvas', 'audio', 'video', 'noscript']);

const tag = (n: Node) => (n.nodeType === 1 ? (n as Element).tagName.toLowerCase() : '');
const styleOf = (e: Element) => (e.getAttribute('style') ?? '').toLowerCase().replace(/\s+/g, '');

function isBlock(n: Node): boolean {
  const t = tag(n);
  if (!t) return false;
  if (BLOCK_TAGS.has(t)) return true;
  return false;
}

interface Ctx {
  resources: Map<string, { mime: string; fileName: string; size: number; width?: number; height?: number }>;
}

function marksFor(e: Element, marks: Mark[]): Mark[] {
  const t = tag(e);
  const add = (m: Mark) => (marks.some((x) => x.type === m.type) ? marks : [...marks, m]);
  let out = marks;
  if (t === 'b' || t === 'strong') out = add({ type: 'bold' });
  if (t === 'i' || t === 'em' || t === 'cite') out = add({ type: 'italic' });
  if (t === 'u' || t === 'ins') out = add({ type: 'underline' });
  if (t === 's' || t === 'strike' || t === 'del') out = add({ type: 'strike' });
  if (t === 'code' || t === 'tt' || t === 'kbd' || t === 'samp') out = add({ type: 'code' });
  if (t === 'a') {
    const href = (e.getAttribute('href') ?? '').trim();
    if (LINK_OK.test(href)) out = add({ type: 'link', attrs: { href } });
  }
  const st = styleOf(e);
  if (st) {
    if (/font-weight:(bold|[6-9]00)/.test(st)) out = add({ type: 'bold' });
    if (st.includes('font-style:italic')) out = add({ type: 'italic' });
    if (/text-decoration[^;]*underline/.test(st)) out = add({ type: 'underline' });
    if (/text-decoration[^;]*line-through/.test(st)) out = add({ type: 'strike' });
    const color = safeColor(/(?:^|;)color:([^;]+)/.exec(st)?.[1]);
    // 글꼴 이름은 띄어쓰기·대소문자를 살려야 해서 원래 style에서 읽는다
    const fontFamily = safeFont(/font-family\s*:\s*([^;]+)/i.exec(e.getAttribute('style') ?? '')?.[1]);
    const fontSize = safeSize(/font-size:([^;]+)/.exec(st)?.[1]);
    if (color || fontFamily || (fontSize && fontSize !== '16px')) {
      const prev = out.find((x) => x.type === 'textStyle')?.attrs ?? {};
      const attrs: Record<string, unknown> = { ...prev };
      if (color) attrs.color = color;
      if (fontFamily) attrs.fontFamily = fontFamily;
      if (fontSize && fontSize !== '16px') attrs.fontSize = fontSize;
      out = [...out.filter((x) => x.type !== 'textStyle'), { type: 'textStyle', attrs }];
    }
    const bg = safeColor(/background(?:-color)?:([^;]+)/.exec(st)?.[1]);
    if (bg && bg !== '#fff' && bg !== '#ffffff') out = [...out.filter((x) => x.type !== 'highlight'), { type: 'highlight', attrs: { color: bg } }];
  }
  if (t === 'sup') out = add({ type: 'superscript' });
  if (t === 'sub') out = add({ type: 'subscript' });
  if (t === 'mark') out = add({ type: 'highlight', attrs: { color: null } });
  // code 마크는 다른 마크와 같이 쓸 수 없다 (Tiptap 기본 스키마)
  if (out.some((m) => m.type === 'code')) out = out.filter((m) => m.type === 'code' || m.type === 'link');
  return out;
}

function inlineNodes(n: Node, marks: Mark[], out: PMNode[]) {
  if (n.nodeType === 3) {
    const text = (n.nodeValue ?? '').replace(/[\t\n\r ]+/g, ' ');
    if (text) out.push(marks.length ? { type: 'text', text, marks } : { type: 'text', text });
    return;
  }
  if (n.nodeType !== 1) return;
  const e = n as Element;
  const t = tag(e);
  if (SKIP_TAGS.has(t)) return;
  if (t === 'br') {
    out.push({ type: 'hardBreak' });
    return;
  }
  if (t === 'en-todo') {
    out.push({ type: 'text', text: e.getAttribute('checked') === 'true' ? '[x] ' : '[ ] ' });
    return;
  }
  if (t === 'en-crypt') {
    out.push({ type: 'text', text: '[암호화된 내용 — 이 앱에서는 열 수 없습니다]', marks: [{ type: 'italic' }] });
    return;
  }
  const m = marksFor(e, marks);
  e.childNodes.forEach((c) => inlineNodes(c, m, out));
}

/** 앞뒤 공백 정리, 같은 마크의 이웃 글자 합치기 */
function tidyInline(nodes: PMNode[]): PMNode[] {
  const out: PMNode[] = [];
  for (const n of nodes) {
    const prev = out[out.length - 1];
    if (n.type === 'text' && prev?.type === 'text' && JSON.stringify(prev.marks ?? []) === JSON.stringify(n.marks ?? [])) prev.text += n.text!;
    else out.push({ ...n });
  }
  // 줄 맨 앞·맨 뒤, 줄바꿈 옆 공백 제거
  for (let i = 0; i < out.length; i++) {
    const n = out[i];
    if (n.type !== 'text') continue;
    if (i === 0 || out[i - 1].type === 'hardBreak') n.text = n.text!.replace(/^ +/, '');
    if (i === out.length - 1 || out[i + 1].type === 'hardBreak') n.text = n.text!.replace(/ +$/, '');
  }
  return out.filter((n) => n.type !== 'text' || n.text);
}

const para = (content: PMNode[] = []): PMNode => {
  const c = tidyInline(content);
  return c.length ? { type: 'paragraph', content: c } : { type: 'paragraph' };
};

function mediaNode(e: Element, ctx: Ctx): PMNode | null {
  const t = tag(e);
  if (t === 'img') {
    const src = (e.getAttribute('src') ?? '').trim();
    return /^https?:\/\//i.test(src) ? { type: IMAGE_NODE, attrs: { src, alt: e.getAttribute('alt') } } : null;
  }
  const hash = (e.getAttribute('hash') ?? '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hash)) return null;
  const r = ctx.resources.get(hash);
  const mime = (r?.mime || e.getAttribute('type') || 'application/octet-stream').toLowerCase();
  const fileName = r?.fileName || '';
  const size = r?.size ?? null;
  if (isImageMime(mime)) {
    const w = Number(e.getAttribute('width')) || r?.width || null;
    const h = Number(e.getAttribute('height')) || r?.height || null;
    return { type: IMAGE_NODE, attrs: { hash, mime, size, fileName, width: w, height: h } };
  }
  return { type: ATTACHMENT_NODE, attrs: { hash, mime, size, fileName } };
}

/** 첫 의미 있는 자식이 en-todo인지 */
function leadingTodo(e: Element): Element | null {
  for (const c of Array.from(e.childNodes)) {
    if (c.nodeType === 3 && !(c.nodeValue ?? '').trim()) continue;
    if (tag(c) === 'en-todo') return c as Element;
    if (c.nodeType === 1 && !isBlock(c) && c.childNodes.length) {
      const inner = leadingTodo(c as Element);
      if (inner) return inner;
    }
    return null;
  }
  return null;
}

function cellBlocks(e: Element, ctx: Ctx): PMNode[] {
  const b = blocks(Array.from(e.childNodes), ctx);
  return b.length ? b : [para()];
}

/** 자식 노드들 → 블록 목록. 인라인이 이어지면 한 문단으로 묶는다. */
function blocks(nodes: Node[], ctx: Ctx): PMNode[] {
  const out: PMNode[] = [];
  let run: PMNode[] = [];
  const flush = () => {
    const c = tidyInline(run);
    if (c.length) out.push({ type: 'paragraph', content: c });
    run = [];
  };
  for (const n of nodes) {
    if (n.nodeType === 1 && SKIP_TAGS.has(tag(n))) continue;
    if (!isBlock(n)) {
      inlineNodes(n, [], run);
      continue;
    }
    flush();
    out.push(...blockOf(n as Element, ctx));
  }
  flush();
  // 할 일 항목을 이어서 하나의 체크리스트로
  const merged: PMNode[] = [];
  for (const b of out) {
    const prev = merged[merged.length - 1];
    if (b.type === 'taskList' && prev?.type === 'taskList') prev.content!.push(...b.content!);
    else merged.push(b);
  }
  return merged;
}

function blockOf(e: Element, ctx: Ctx): PMNode[] {
  const t = tag(e);
  const st = styleOf(e);
  switch (t) {
    case 'hr':
      return [{ type: 'horizontalRule' }];
    case 'en-media':
    case 'img': {
      const m = mediaNode(e, ctx);
      return m ? [m] : [];
    }
    case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': {
      const run: PMNode[] = [];
      e.childNodes.forEach((c) => inlineNodes(c, [], run));
      const c = tidyInline(run);
      return [{ type: 'heading', attrs: { level: Math.min(Number(t[1]), 3) }, ...(c.length ? { content: c } : {}) }];
    }
    case 'pre':
      return [codeBlock(e.textContent ?? '')];
    case 'blockquote': {
      const b = blocks(Array.from(e.childNodes), ctx);
      return [{ type: 'blockquote', content: b.length ? b : [para()] }];
    }
    case 'ul':
    case 'ol': {
      const items = Array.from(e.children).filter((c) => tag(c) === 'li');
      if (st.includes('--en-todo:true')) {
        return [{
          type: 'taskList',
          content: items.map((li) => ({ type: 'taskItem', attrs: { checked: styleOf(li).includes('--en-checked:true') }, content: firstParagraph(blocks(Array.from(li.childNodes), ctx)) })),
        }];
      }
      if (!items.length) return [];
      return [{
        type: t === 'ol' ? 'orderedList' : 'bulletList',
        content: items.map((li) => ({ type: 'listItem', content: firstParagraph(blocks(Array.from(li.childNodes), ctx)) })),
      }];
    }
    case 'li':
      return blocks(Array.from(e.childNodes), ctx);
    case 'table':
      return tableOf(e, ctx);
    default: {
      if (st.includes('--en-task-group:true')) {
        const id = /--en-id:([^;]+)/.exec(st)?.[1] ?? '';
        return id ? [{ type: ENEX_TASK_GROUP, attrs: { id } }] : [];
      }
      if (/page-break-after:always|break-after:page/.test(st) && !(e.textContent ?? '').trim()) return [{ type: 'pageBreak' }];
      if (st.includes('-en-codeblock:true')) {
        // 줄마다 <div>로 들어 있다
        const lines = Array.from(e.children).length ? Array.from(e.childNodes).map((c) => (c.textContent ?? '').replace(/\n$/, '')) : [e.textContent ?? ''];
        return [codeBlock(lines.join('\n'))];
      }
      const todo = leadingTodo(e);
      if (todo) {
        const checked = todo.getAttribute('checked') === 'true';
        todo.remove();
        return [{ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked }, content: firstParagraph(blocks(Array.from(e.childNodes), ctx)) }] }];
      }
      const hasBlock = Array.from(e.childNodes).some(isBlock);
      if (hasBlock) return blocks(Array.from(e.childNodes), ctx);
      const run: PMNode[] = [];
      e.childNodes.forEach((c) => inlineNodes(c, [], run));
      // <div><br/></div> 는 빈 줄
      const onlyBreak = run.length > 0 && run.every((r) => r.type === 'hardBreak' || (r.type === 'text' && !r.text!.trim()));
      const p = onlyBreak ? para() : para(run);
      const align = /text-align:(center|right|justify)/.exec(st)?.[1];
      return [align ? { ...p, attrs: { ...(p.attrs ?? {}), textAlign: align } } : p];
    }
  }
}

function codeBlock(text: string): PMNode {
  const t = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  return t ? { type: 'codeBlock', attrs: { language: null }, content: [{ type: 'text', text: t }] } : { type: 'codeBlock', attrs: { language: null } };
}

/** listItem·taskItem은 문단으로 시작해야 한다 */
function firstParagraph(b: PMNode[]): PMNode[] {
  if (!b.length) return [para()];
  if (b[0].type !== 'paragraph') return [para(), ...b];
  return b;
}

/** note가 내보낸 행 높이 */
function rowAttrs(r: Element): { attrs?: { rowHeight: number } } {
  const h = validRowHeight(Number(/(?:^|;)height:([\d.]+)px/.exec(styleOf(r))?.[1]));
  return h ? { attrs: { rowHeight: h } } : {};
}

/** 첫 행에 적힌 열 너비를 <colgroup>으로 (모든 열을 정했을 때만) */
function colgroup(table: PMNode): string {
  const w = (table.content?.[0]?.content ?? []).flatMap((c) => (Array.isArray(c.attrs?.colwidth) ? (c.attrs!.colwidth as unknown[]) : [0]));
  return w.length && w.every((x) => typeof x === 'number' && x > 0) ? `<colgroup>${w.map((x) => `<col style="width:${Math.round(x as number)}px;"/>`).join('')}</colgroup>` : '';
}

/** <colgroup>의 열 너비(px). 모든 열에 px 너비가 있을 때만 (Evernote와 note가 내보낸 표) */
function colWidths(e: Element, cols: number): number[] | null {
  const group = Array.from(e.children).find((c) => tag(c) === 'colgroup');
  const w = Array.from(group?.children ?? []).map((c) => Math.round(Number(/(?:^|;)width:([\d.]+)px/.exec(styleOf(c))?.[1]) || 0));
  return w.length === cols && w.every((x) => x > 0 && x < 10_000) ? w.map((x) => Math.max(MIN_COL_WIDTH, x)) : null;
}

function tableOf(e: Element, ctx: Ctx): PMNode[] {
  const rows: Element[] = [];
  const walk = (x: Element) => {
    for (const c of Array.from(x.children)) {
      const t = tag(c);
      if (t === 'tr') rows.push(c);
      else if (t === 'thead' || t === 'tbody' || t === 'tfoot') walk(c);
    }
  };
  walk(e);
  const pmRows = rows
    .map((r) => {
      const cells = Array.from(r.children).filter((c) => tag(c) === 'td' || tag(c) === 'th');
      return {
        type: 'tableRow',
        ...rowAttrs(r),
        content: cells.map((c) => ({
          type: tag(c) === 'th' ? 'tableHeader' : 'tableCell',
          attrs: { colspan: Math.max(1, Number(c.getAttribute('colspan')) || 1), rowspan: Math.max(1, Number(c.getAttribute('rowspan')) || 1), colwidth: null as number[] | null },
          content: cellBlocks(c, ctx).filter((b) => b.type !== 'table'), // 표 안의 표는 펼친다
        })),
      };
    })
    .filter((r) => r.content.length);
  if (!pmRows.length) return [];
  // 칸 수를 맞춘다 (합친 칸은 colspan만큼 센다, rowspan은 무시한 근사)
  const width = (r: PMNode) => r.content!.reduce((s, c) => s + Number(c.attrs!.colspan), 0);
  const cols = Math.max(...pmRows.map(width));
  for (const r of pmRows) {
    for (const c of r.content) if (!c.content.length) c.content = [para()];
    for (let w = width(r); w < cols; w++) r.content.push({ type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null }, content: [para()] });
  }
  const widths = colWidths(e, cols);
  for (const r of pmRows) {
    let col = 0;
    for (const c of r.content) {
      c.attrs.rowspan = 1;
      const span = Number(c.attrs.colspan);
      if (widths) c.attrs.colwidth = widths.slice(col, col + span);
      col += span;
    }
  }
  return [{ type: 'table', content: pmRows }];
}

/** ENML 문자열 → 에디터 문서 */
export function enmlToDoc(enml: string, resources: EnexNote['resources'] = []): PMNode {
  const ctx: Ctx = { resources: new Map(resources.map((r) => [r.hash, { mime: r.mime, fileName: r.fileName, size: r.data.byteLength, width: r.width, height: r.height }])) };
  const src = enml
    .replace(/<\?xml[^>]*\?>/gi, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    // HTML 파서는 사용자 정의 태그의 '/>'를 닫힘으로 보지 않으므로 바꿔 둔다
    .replace(/<(en-media|en-todo)\b([^>]*?)\/>/gi, '<$1$2></$1>');
  const dom = new DOMParser().parseFromString(`<!doctype html><html><body>${src}</body></html>`, 'text/html');
  const root = dom.querySelector('en-note') ?? dom.body;
  const content = blocks(Array.from(root.childNodes), ctx);
  return { type: 'doc', content: content.length ? content : [para()] };
}

/** ENEX 파일 → 노트 목록 */
export function parseEnex(xml: string): EnexNote[] {
  const dom = new DOMParser().parseFromString(xml.replace(/^﻿/, ''), 'application/xml');
  if (dom.getElementsByTagName('parsererror').length) throw new EnexError('ENEX 파일을 읽지 못했습니다. 파일이 손상됐거나 ENEX 형식이 아닙니다.');
  const root = dom.documentElement;
  if (!root || root.tagName !== 'en-export') throw new EnexError('ENEX 파일이 아닙니다 (en-export 요소가 없음).');
  const child = (e: Element, name: string) => Array.from(e.children).find((c) => c.tagName === name) ?? null;
  const text = (e: Element | null, name: string) => (e ? child(e, name)?.textContent ?? null : null);

  return Array.from(root.children)
    .filter((n) => n.tagName === 'note')
    .map((n) => {
      const resources: EnexResource[] = Array.from(n.children)
        .filter((c) => c.tagName === 'resource')
        .flatMap((r) => {
          const data = child(r, 'data')?.textContent;
          if (!data) return [];
          let bytes: Uint8Array;
          try {
            bytes = base64ToBytes(data);
          } catch {
            return [];
          }
          const ra = child(r, 'resource-attributes');
          const fileName = cleanFileName(text(ra, 'file-name') ?? '');
          const res: EnexResource = { hash: md5Bytes(bytes), mime: guessMime(fileName, (text(r, 'mime') ?? '').trim()), data: bytes, fileName: text(ra, 'file-name') ? fileName : '' };
          const w = Number(text(r, 'width'));
          const h = Number(text(r, 'height'));
          if (w > 0) res.width = w;
          if (h > 0) res.height = h;
          return [res];
        });
      const attrsEl = child(n, 'note-attributes');
      const attributes: NoteAttributes = {};
      const str = (name: string) => text(attrsEl, name)?.trim() || undefined;
      const date = (name: string) => parseEnexDate(text(attrsEl, name));
      if (str('author')) attributes.author = str('author');
      if (str('source')) attributes.source = str('source');
      if (str('source-url') && /^https?:/i.test(str('source-url')!)) attributes.sourceURL = str('source-url');
      if (str('source-application')) attributes.sourceApplication = str('source-application');
      if (str('place-name')) attributes.placeName = str('place-name');
      if (date('subject-date')) attributes.subjectDate = date('subject-date');
      if (date('reminder-time')) attributes.reminderTime = date('reminder-time');
      if (date('reminder-order')) attributes.reminderOrder = date('reminder-order');
      if (date('reminder-done-time')) attributes.reminderDoneTime = date('reminder-done-time');
      const tasks: EnexTask[] = Array.from(n.children)
        .filter((c) => c.tagName === 'task')
        .map((t) => {
          const v = (name: string) => text(t, name)?.trim() ?? '';
          const status = v('taskStatus').toLowerCase();
          const done = status === 'completed' || status === 'complete' || status === 'done';
          const dueRaw = parseEnexDate(v('dueDate'));
          const dueAllDay = dueRaw != null && v('dueDateUIOption').toLowerCase() === 'date_only';
          const reminders = Array.from(t.children).filter((c) => c.tagName === 'reminder');
          const remindAt = reminders
            .filter((r) => !/^(dismissed|muted|done)$/i.test(text(r, 'reminderStatus')?.trim() ?? ''))
            .map((r) => parseEnexDate(text(r, 'reminderDate')))
            .find((x): x is number => x != null);
          const task: EnexTask = {
            title: v('title'),
            done,
            dueAllDay,
            flagged: v('taskFlag').toLowerCase() === 'true',
            group: v('taskGroupNoteLevelID').toLowerCase(),
            sortWeight: v('sortWeight'),
          };
          if (dueRaw != null) task.due = dueAllDay ? localDayOf(dueRaw, v('timeZone')) : dueRaw;
          if (done) task.completed = parseEnexDate(v('statusUpdated')) ?? parseEnexDate(v('updated')) ?? Date.now();
          if (remindAt != null) task.remindAt = remindAt;
          const created = parseEnexDate(v('created'));
          const updated = parseEnexDate(v('updated'));
          if (created != null) task.created = created;
          if (updated != null) task.updated = updated;
          return task;
        });
      return {
        title: (text(n, 'title') ?? '').trim(),
        created: parseEnexDate(text(n, 'created')),
        updated: parseEnexDate(text(n, 'updated')),
        tags: Array.from(n.children).filter((c) => c.tagName === 'tag').map((c) => (c.textContent ?? '').trim()).filter(Boolean),
        attributes,
        content: enmlToDoc(text(n, 'content') ?? '', resources),
        resources,
        tasks,
      };
    });
}

/**
 * 날짜만 정한 마감: Evernote는 그 사람 시간대의 그날 끝(23:59:59)을 UTC로 적는다.
 * 그 시간대로 날짜를 읽고, 이 기기 시간대의 그날 0시로 바꾼다 (앱의 종일 마감 규칙).
 */
export function localDayOf(t: number, timeZone?: string): number {
  let y: number, m: number, d: number;
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(t));
    const get = (k: string) => Number(parts.find((p) => p.type === k)?.value);
    [y, m, d] = [get('year'), get('month'), get('day')];
  } catch {
    // 모르는 시간대 이름
    const x = new Date(t);
    [y, m, d] = [x.getFullYear(), x.getMonth() + 1, x.getDate()];
  }
  return new Date(y, m - 1, d).getTime();
}

/** 작업 정렬 열쇠(sortWeight)는 글자 순서로 비교한다 */
export const bySortWeight = (a: EnexTask, b: EnexTask) => (a.sortWeight < b.sortWeight ? -1 : a.sortWeight > b.sortWeight ? 1 : 0);

/**
 * 작업 묶음 자리를 작업 줄로 바꾼다. lines: 묶음 id → 넣을 줄들, orphans: 본문에 자리가 없는 작업 줄(노트 맨 위에 둔다).
 * 자리는 문서 어디에 있든(표·인용 안 포함) 찾아 바꾼다. 줄이 없는 자리는 지운다.
 */
export function fillTaskGroups(doc: PMNode, lines: Map<string, PMNode[]>, orphans: PMNode[] = []): PMNode {
  const used = new Set<string>();
  const walk = (nodes: PMNode[]): PMNode[] =>
    nodes.flatMap((n) => {
      if (n.type === ENEX_TASK_GROUP) {
        const id = String(n.attrs?.id ?? '');
        if (used.has(id)) return [];
        used.add(id);
        return lines.get(id) ?? [];
      }
      return n.content ? [{ ...n, content: walk(n.content) }] : [n];
    });
  const body = walk(doc.content ?? []);
  // 자리를 못 찾은 묶음의 작업도 버리지 않는다
  const rest = [...lines].filter(([id]) => !used.has(id)).flatMap(([, l]) => l);
  // 표 칸·목록 항목 안에서 지워져 비었으면 빈 문단을 둔다
  const fix = (n: PMNode): PMNode => {
    if (!n.content) return n;
    const c = n.content.map(fix);
    const needs = ['tableCell', 'tableHeader', 'blockquote', 'listItem', 'taskItem'].includes(n.type);
    return { ...n, content: needs && !c.length ? [{ type: 'paragraph' }] : c };
  };
  const content = [...orphans, ...rest, ...body].map(fix);
  return { ...doc, content: content.length ? content : [{ type: 'paragraph' }] };
}

// ───────────────────────── 에디터 JSON → ENML ─────────────────────────

function inlineEnml(nodes: PMNode[] = []): string {
  return nodes
    .map((n) => {
      if (n.type === 'hardBreak') return '<br/>';
      if (n.type === 'noteLink') return `<span style="color:#2f7fb8;">[[${esc(xmlSafe(String(n.attrs?.title || '제목 없음')))}]]</span>`;
      if (n.type === 'mention') return `<b>@${esc(xmlSafe(String(n.attrs?.label ?? n.attrs?.id ?? '')))}</b>`;
      if (n.type === 'inlineMath') return `<code>${esc(xmlSafe(String(n.attrs?.latex ?? '')))}</code>`;
      if (n.type !== 'text') return '';
      let s = esc(xmlSafe(n.text ?? ''));
      for (const m of n.marks ?? []) {
        if (m.type === 'bold') s = `<b>${s}</b>`;
        else if (m.type === 'italic') s = `<i>${s}</i>`;
        else if (m.type === 'underline') s = `<u>${s}</u>`;
        else if (m.type === 'strike') s = `<s>${s}</s>`;
        else if (m.type === 'code') s = `<code>${s}</code>`;
        else if (m.type === 'superscript') s = `<sup>${s}</sup>`;
        else if (m.type === 'subscript') s = `<sub>${s}</sub>`;
        else if (m.type === 'textStyle') {
          const css = [safeColor(m.attrs?.color) && `color:${safeColor(m.attrs!.color)};`, safeFont(m.attrs?.fontFamily) && `font-family:${safeFont(m.attrs!.fontFamily)!.replace(/"/g, "'")};`, safeSize(m.attrs?.fontSize) && `font-size:${safeSize(m.attrs!.fontSize)};`].filter(Boolean).join('');
          if (css) s = `<span style="${css}">${s}</span>`;
        }
        else if (m.type === 'highlight') s = `<span style="background-color:${safeColor(m.attrs?.color) ?? '#fff3a3'};">${s}</span>`;
        else if (m.type === 'link' && LINK_OK.test(String(m.attrs?.href ?? ''))) s = `<a href="${esc(String(m.attrs!.href))}">${s}</a>`;
      }
      return s;
    })
    .join('');
}

const textOf = (n: PMNode): string => (n.text ?? '') + (n.content ?? []).map(textOf).join('');

const alignStyle = (n: PMNode) => {
  const a = String(n.attrs?.textAlign ?? '');
  return a === 'center' || a === 'right' || a === 'justify' ? ` style="text-align:${a};"` : '';
};

function blockEnml(n: PMNode, have: Set<string>): string {
  const kids = (c: PMNode[] = []) => c.map((x) => blockEnml(x, have)).join('');
  switch (n.type) {
    case 'paragraph': {
      const s = inlineEnml(n.content);
      return `<div${alignStyle(n)}>${s || '<br/>'}</div>`;
    }
    case 'heading': {
      const l = Math.min(Math.max(Number(n.attrs?.level) || 1, 1), 6);
      return `<h${l}${alignStyle(n)}>${inlineEnml(n.content)}</h${l}>`;
    }
    case 'pageBreak':
      return '<div style="page-break-after:always;"></div>';
    case 'bulletList':
    case 'orderedList': {
      const t = n.type === 'bulletList' ? 'ul' : 'ol';
      return `<${t}>${(n.content ?? []).map((li) => `<li>${kids(li.content)}</li>`).join('')}</${t}>`;
    }
    case 'taskList':
      return (n.content ?? [])
        .map((item) => {
          const [first, ...rest] = item.content ?? [];
          const head = first?.type === 'paragraph' ? inlineEnml(first.content) : '';
          return `<div><en-todo checked="${item.attrs?.checked ? 'true' : 'false'}"/>${head}</div>${first && first.type !== 'paragraph' ? blockEnml(first, have) : ''}${kids(rest)}`;
        })
        .join('');
    case 'blockquote':
      return `<blockquote>${kids(n.content)}</blockquote>`;
    case 'codeBlock':
      return `<div style="-en-codeblock:true;">${textOf(n)
        .split('\n')
        .map((l) => `<div>${l ? esc(xmlSafe(l)) : '<br/>'}</div>`)
        .join('')}</div>`;
    case 'horizontalRule':
      return '<hr/>';
    case 'blockMath':
      return `<div style="-en-codeblock:true;"><div>${esc(xmlSafe(String(n.attrs?.latex ?? '')))}</div></div>`;
    case 'mermaid':
      return `<div style="-en-codeblock:true;">${String(n.attrs?.code ?? '')
        .split('\n')
        .map((l) => `<div>${l ? esc(xmlSafe(l)) : '<br/>'}</div>`)
        .join('')}</div>`;
    case 'linkCard': {
      const href = String(n.attrs?.href ?? '');
      const ok = /^https?:\/\//i.test(href);
      const t = esc(xmlSafe(String(n.attrs?.title || href)));
      const d = String(n.attrs?.description ?? '');
      return `<div style="padding:8px 12px;border:1px solid #ddd;border-radius:8px;">${ok ? `<a href="${esc(href)}">${t}</a>` : t}${d ? `<br/>${esc(xmlSafe(d))}` : ''}</div>`;
    }
    case 'toc':
      return '';
    case 'noteTask':
      return `<div><en-todo checked="false"/>${esc(xmlSafe(String(n.attrs?.title || '제목 없는 작업')))}</div>`;
    case 'encrypted':
      return '<div><i>[암호화된 글 — note 앱에서 풀 수 있습니다]</i></div>';
    case 'callout':
      return `<div style="padding:8px 12px;border-left:4px solid #2fa4b8;background-color:#eef7f9;">${kids(n.content)}</div>`;
    case 'detailsSummary':
      return `<div><b>${inlineEnml(n.content)}</b></div>`;
    case 'table':
      return `<table style="border-collapse:collapse;">${colgroup(n)}<tbody>${(n.content ?? [])
        .map((r) => `<tr${validRowHeight(r.attrs?.rowHeight) ? ` style="height:${validRowHeight(r.attrs!.rowHeight)}px;"` : ''}>${(r.content ?? [])
          .map((c) => {
            const t = c.type === 'tableHeader' ? 'th' : 'td';
            const span = `${Number(c.attrs?.colspan) > 1 ? ` colspan="${Number(c.attrs!.colspan)}"` : ''}${Number(c.attrs?.rowspan) > 1 ? ` rowspan="${Number(c.attrs!.rowspan)}"` : ''}`;
            return `<${t}${span} style="border:1px solid #ccc;padding:4px;">${kids(c.content)}</${t}>`;
          })
          .join('')}</tr>`)
        .join('')}</tbody></table>`;
    case IMAGE_NODE:
    case ATTACHMENT_NODE: {
      const a = n.attrs ?? {};
      const hash = typeof a.hash === 'string' ? a.hash : '';
      if (hash && have.has(hash)) {
        const size = n.type === IMAGE_NODE && a.width && a.height ? ` width="${Number(a.width)}" height="${Number(a.height)}"` : '';
        const cap = n.type === IMAGE_NODE && a.caption ? `<div style="text-align:center;color:#837f7e;font-size:13px;">${esc(String(a.caption))}</div>` : '';
        return `<div><en-media hash="${hash}" type="${esc(String(a.mime || 'application/octet-stream'))}"${size}/></div>${cap}`;
      }
      if (typeof a.src === 'string' && /^https?:\/\//i.test(a.src)) return `<div><img src="${esc(a.src)}"/></div>`;
      return `<div><i>[첨부를 찾지 못함: ${esc(String(a.fileName || '파일'))}]</i></div>`;
    }
    default:
      return n.content ? kids(n.content) : '';
  }
}

/** 에디터 문서 → ENML. have: 함께 내보내는 첨부 해시 (없는 첨부는 글로 남긴다) */
export function docToEnml(doc: unknown, have: Set<string> = new Set()): string {
  const d = doc as PMNode;
  const body = (d?.content ?? []).map((n) => blockEnml(n, have)).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n<!DOCTYPE en-note SYSTEM "http://xml.evernote.com/pub/enml2.dtd">\n<en-note>${body}</en-note>`;
}

export interface ExportNote {
  title: string;
  created: number;
  updated: number;
  tags: string[];
  attributes: NoteAttributes;
  content: unknown;
  resources: EnexResource[];
}

const cdata = (s: string) => `<![CDATA[${s.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;

/** 노트들 → ENEX 파일 내용 */
export function buildEnex(notes: ExportNote[], now = Date.now()): string {
  const parts: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE en-export SYSTEM "http://xml.evernote.com/pub/evernote-export4.dtd">',
    `<en-export export-date="${formatEnexDate(now)}" application="note" version="0.1">`,
  ];
  for (const n of notes) {
    const have = new Set(n.resources.map((r) => r.hash));
    const a = n.attributes;
    const attr: string[] = [];
    const put = (name: string, v: string | number | undefined) => v !== undefined && v !== '' && attr.push(`<${name}>${esc(xmlSafe(String(v)))}</${name}>`);
    if (a.subjectDate) put('subject-date', formatEnexDate(a.subjectDate));
    put('author', a.author);
    put('source', a.source);
    put('source-url', a.sourceURL);
    put('source-application', a.sourceApplication);
    if (a.reminderOrder) put('reminder-order', formatEnexDate(a.reminderOrder));
    if (a.reminderTime) put('reminder-time', formatEnexDate(a.reminderTime));
    if (a.reminderDoneTime) put('reminder-done-time', formatEnexDate(a.reminderDoneTime));
    put('place-name', a.placeName);
    parts.push(
      '<note>',
      `<title>${esc(xmlSafe(noteTitle(n)))}</title>`,
      `<created>${formatEnexDate(n.created)}</created>`,
      `<updated>${formatEnexDate(n.updated)}</updated>`,
      ...n.tags.map((t) => `<tag>${esc(xmlSafe(t))}</tag>`),
      `<note-attributes>${attr.join('')}</note-attributes>`,
      `<content>${cdata(docToEnml(n.content, have))}</content>`,
      ...n.resources.map(
        (r) =>
          `<resource><data encoding="base64">\n${bytesToBase64(r.data)}\n</data><mime>${esc(r.mime)}</mime>${r.width ? `<width>${r.width}</width>` : ''}${r.height ? `<height>${r.height}</height>` : ''}<resource-attributes>${r.fileName ? `<file-name>${esc(xmlSafe(r.fileName))}</file-name>` : ''}</resource-attributes></resource>`,
      ),
      '</note>',
    );
  }
  parts.push('</en-export>');
  return parts.join('\n');
}
