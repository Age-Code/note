/**
 * 편집기에 넣기 전 문서 JSON 바로잡기 (웹·휴대폰·공유 화면이 같이 쓴다).
 * ProseMirror는 JSON의 속성 값을 그대로 믿는다. 표 칸의 colspan이 숫자가 아니면 표 계산이 예외를 던져
 * 노트 하나 때문에 앱 전체가 하얗게 멈췄다(점검 12-18). API·MCP·공유 편집·가져오기로 들어온 문서도
 * 같은 길을 지나므로, 열기 전에 모양을 고친다. 정상 문서는 그대로(같은 객체) 돌려준다.
 */

import { validRowHeight } from './tableSize';

type Json = Record<string, unknown>;

const MAX_SPAN = 1000;
const MAX_DEPTH = 200;

const posInt = (v: unknown, max: number): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
};

function fixAttrs(type: string, attrs: Json): Json | null {
  let out: Json | null = null;
  const set = (k: string, v: unknown) => {
    if (attrs[k] === v) return;
    out ??= { ...attrs };
    out[k] = v;
  };
  if (type === 'tableCell' || type === 'tableHeader') {
    const colspan = posInt(attrs.colspan ?? 1, MAX_SPAN) ?? 1;
    set('colspan', colspan);
    set('rowspan', posInt(attrs.rowspan ?? 1, MAX_SPAN) ?? 1);
    const w = attrs.colwidth;
    const okW = w == null || (Array.isArray(w) && w.length === colspan && w.every((x) => x === 0 || (typeof x === 'number' && Number.isFinite(x) && x > 0 && x < 100_000)));
    if (!okW) set('colwidth', null);
  } else if (type === 'tableRow') {
    if (attrs.rowHeight != null) set('rowHeight', validRowHeight(attrs.rowHeight));
  } else if (type === 'heading') {
    if (attrs.level !== undefined) set('level', posInt(attrs.level, 6) ?? 1);
  } else if (type === 'orderedList') {
    if (attrs.start !== undefined && !(Number.isInteger(attrs.start) && Math.abs(attrs.start as number) < 1e9)) set('start', 1);
  }
  return out;
}

function fixNode(node: unknown, depth: number): unknown {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return null;
  const n = node as Json;
  if (typeof n.type !== 'string') return null;
  if (n.type === 'text' && (typeof n.text !== 'string' || !n.text)) return null;
  let out: Json | null = null;
  const copy = () => (out ??= { ...n });

  if (n.attrs !== undefined) {
    if (!n.attrs || typeof n.attrs !== 'object' || Array.isArray(n.attrs)) delete copy().attrs;
    else {
      const a = fixAttrs(n.type, n.attrs as Json);
      if (a) copy().attrs = a;
    }
  }
  if (n.marks !== undefined) {
    if (!Array.isArray(n.marks)) delete copy().marks;
    else if (n.marks.some((m) => !m || typeof m !== 'object' || typeof (m as Json).type !== 'string')) copy().marks = n.marks.filter((m) => m && typeof m === 'object' && typeof (m as Json).type === 'string');
  }
  if (n.content !== undefined) {
    if (!Array.isArray(n.content) || depth > MAX_DEPTH) delete copy().content;
    else {
      let changed = false;
      const kids: unknown[] = [];
      for (const c of n.content) {
        const f = fixNode(c, depth + 1);
        if (f !== c) changed = true;
        if (f) kids.push(f);
      }
      if (changed) copy().content = kids;
    }
  }
  return out ?? n;
}

/** 편집기에 넣을 문서. 문서 모양이 아니면 빈 문서 */
export function safeDoc<T = unknown>(doc: T): T {
  if (typeof doc === 'string') return doc; // HTML 문자열은 편집기가 HTML로 읽는다(속성은 parseHTML이 거름)
  const fixed = fixNode(doc, 0) as Json | null;
  if (!fixed || fixed.type !== 'doc') return { type: 'doc', content: [{ type: 'paragraph' }] } as T;
  return fixed as T;
}
