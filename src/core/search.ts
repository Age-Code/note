/**
 * 검색 문법 — 구현 명세 ③ §3.
 * 지원: 단어(AND), "구절", 접두어*, -제외, any:(OR), intitle:, notebook:, stack:, tag:, -tag:, tag:*,
 *       created:, updated: (YYYYMMDD 또는 day-N / week-N / month-N / year-N), todo:true|false|*
 *       resource:image/* · resource:application/pdf (첨부 형식), 파일 이름도 단어로 찾는다
 * 아직 안 함: AND/OR/NOT 괄호식, source:, contains:, encryption: (다음 단계)
 * 한국어는 형태소 분석 없이 대소문자 무시 부분 일치로 찾는다(추정: 개인 노트 규모에서는 충분).
 */
import type { Note } from './types';
import { mimeMatches } from './files';

export type Term =
  | { kind: 'word'; value: string; negate: boolean }
  | { kind: 'intitle'; value: string; negate: boolean }
  | { kind: 'notebook'; value: string; negate: boolean }
  | { kind: 'stack'; value: string; negate: boolean }
  | { kind: 'tag'; value: string; negate: boolean }
  | { kind: 'created' | 'updated'; value: string; negate: boolean }
  | { kind: 'todo'; value: 'true' | 'false' | '*'; negate: boolean }
  | { kind: 'resource'; value: string; negate: boolean };

export interface ParsedQuery {
  any: boolean;
  terms: Term[];
}

/** 공백으로 나누되 따옴표 안 공백은 유지한다. modifier:"두 단어" 도 하나로 본다. */
export function tokenize(q: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuote = false;
  for (const ch of q) {
    if (ch === '"') {
      inQuote = !inQuote;
      cur += ch;
    } else if (/\s/.test(ch) && !inQuote) {
      if (cur) out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

const unquote = (s: string) => s.replace(/^"(.*)"$/s, '$1').replace(/"/g, '');

const MODIFIERS = ['intitle', 'notebook', 'stack', 'tag', 'created', 'updated', 'todo', 'resource'] as const;

export function parseQuery(q: string): ParsedQuery {
  const tokens = tokenize(q.trim());
  let any = false;
  const terms: Term[] = [];
  for (let tok of tokens) {
    if (tok.toLowerCase() === 'any:') {
      any = true;
      continue;
    }
    let negate = false;
    if (tok.startsWith('-') && tok.length > 1) {
      negate = true;
      tok = tok.slice(1);
    }
    const m = /^([a-z]+):(.*)$/i.exec(tok);
    const mod = m?.[1].toLowerCase();
    if (m && mod && (MODIFIERS as readonly string[]).includes(mod)) {
      const value = unquote(m[2]);
      if (mod === 'todo') {
        const v = value.toLowerCase();
        terms.push({ kind: 'todo', value: v === 'false' ? 'false' : v === 'true' ? 'true' : '*', negate });
      } else if (value) {
        terms.push({ kind: mod as Exclude<Term['kind'], 'word' | 'todo'>, value, negate } as Term);
      }
      continue;
    }
    const value = unquote(tok);
    if (value) terms.push({ kind: 'word', value, negate });
  }
  return { any, terms };
}

export interface SearchContext {
  now: number;
  notebookName(guid: string): string;
  notebookStack(guid: string): string | null;
  tagName(guid: string): string;
}

/** 접두어* 를 지원하는 대소문자 무시 비교 */
function nameMatches(name: string, pattern: string): boolean {
  const n = name.toLocaleLowerCase();
  const p = pattern.toLocaleLowerCase();
  if (p.endsWith('*')) return n.startsWith(p.slice(0, -1));
  return n === p;
}

function textMatches(text: string, pattern: string): boolean {
  const t = text.toLocaleLowerCase();
  const p = pattern.toLocaleLowerCase();
  return t.includes(p.endsWith('*') ? p.slice(0, -1) : p);
}

/** created:/updated: 값 → 기준 시각(ms). 해석 불가면 null. */
export function resolveDate(value: string, now: number): number | null {
  const abs = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  if (abs) return new Date(Number(abs[1]), Number(abs[2]) - 1, Number(abs[3])).getTime();
  const rel = /^(day|week|month|year)(?:-(\d+))?$/i.exec(value);
  if (!rel) return null;
  const n = Number(rel[2] ?? 0);
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  switch (rel[1].toLowerCase()) {
    case 'day':
      d.setDate(d.getDate() - n);
      break;
    case 'week':
      d.setDate(d.getDate() - d.getDay() - 7 * n); // 그 주 일요일
      break;
    case 'month':
      d.setDate(1);
      d.setMonth(d.getMonth() - n);
      break;
    case 'year':
      d.setMonth(0, 1);
      d.setFullYear(d.getFullYear() - n);
      break;
  }
  return d.getTime();
}

function termMatches(term: Term, note: Note, ctx: SearchContext): boolean {
  switch (term.kind) {
    case 'word':
      return textMatches(note.title, term.value) || textMatches(note.contentText, term.value) || (note.resources ?? []).some((r) => textMatches(r.fileName, term.value));
    case 'intitle':
      return textMatches(note.title, term.value);
    case 'notebook':
      return nameMatches(ctx.notebookName(note.notebookGuid), term.value);
    case 'stack': {
      const s = ctx.notebookStack(note.notebookGuid);
      return s != null && nameMatches(s, term.value);
    }
    case 'tag':
      if (term.value === '*') return note.tagGuids.length > 0;
      return note.tagGuids.some((g) => nameMatches(ctx.tagName(g), term.value));
    case 'created':
    case 'updated': {
      const t = resolveDate(term.value, ctx.now);
      if (t == null) return true; // 해석 못 하는 값은 조건에서 뺀다
      return (term.kind === 'created' ? note.created : note.updated) >= t;
    }
    case 'resource':
      return (note.resources ?? []).some((r) => mimeMatches(r.mime, term.value));
    case 'todo':
      if (term.value === '*') return note.hasTodo;
      if (term.value === 'false') return note.hasUncheckedTodo;
      return note.hasCheckedTodo;
  }
}

export function matchNote(q: ParsedQuery, note: Note, ctx: SearchContext): boolean {
  if (q.terms.length === 0) return true;
  const results = q.terms.map((t) => termMatches(t, note, ctx) !== t.negate);
  return q.any ? results.some(Boolean) : results.every(Boolean);
}
