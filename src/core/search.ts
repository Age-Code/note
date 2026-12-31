/**
 * 검색 문법 — 구현 명세 ③ §3.
 * 지원: 단어(AND), "구절", 접두어*, -제외, any:(OR), intitle:, notebook:, stack:, tag:, -tag:, tag:*,
 *       created:, updated: (YYYYMMDD 또는 day-N / week-N / month-N / year-N), todo:true|false|*
 *       resource:image/* · resource:application/pdf (첨부 형식), 파일 이름도 단어로 찾는다
 *       ( ) 묶기, OR, NOT / - (낱말·괄호 앞)
 *       contains:task|taskCompleted|taskNotCompleted|calendarEvent (2단계 작업·일정)
 *       reminderOrder:* · reminderTime:* · reminderDoneTime:* (리마인더 있는 노트), reminderTime:day+1 처럼 날짜 이후
 * 아직 안 함: source:, 그 밖의 contains:, encryption:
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
  | { kind: 'resource'; value: string; negate: boolean }
  | { kind: 'contains'; value: string; negate: boolean }
  | { kind: 'reminderorder' | 'remindertime' | 'reminderdonetime'; value: string; negate: boolean };

export type Expr =
  | { op: 'term'; term: Term }
  | { op: 'and' | 'or'; items: Expr[] }
  | { op: 'not'; item: Expr };

export interface ParsedQuery {
  any: boolean;
  /** 모든 낱말 조건 (강조 표시 등에 쓴다) */
  terms: Term[];
  /** 괄호·AND·OR·NOT을 반영한 식 */
  root: Expr;
}

/**
 * 공백으로 나누되 따옴표 안 공백은 유지한다. modifier:"두 단어" 도 하나로 본다.
 * 낱말 맨 앞의 ( 와 짝이 맞는 ) 는 따로 떼어 괄호로 쓴다. -( 는 '-' 와 '(' 두 개가 된다.
 */
export function tokenize(q: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuote = false;
  let depth = 0;
  for (const ch of q) {
    if (ch === '"') {
      inQuote = !inQuote;
      cur += ch;
    } else if (!inQuote && ch === '(' && (cur === '' || cur === '-')) {
      if (cur) out.push(cur);
      out.push('(');
      cur = '';
      depth++;
    } else if (!inQuote && ch === ')' && depth > 0) {
      if (cur) out.push(cur);
      out.push(')');
      cur = '';
      depth--;
    } else if (/\s/.test(ch) && !inQuote) {
      if (cur) out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

const unquote = (s: string) => s.replace(/^"(.*)"$/s, '$1').replace(/"/g, '');

const MODIFIERS = ['intitle', 'notebook', 'stack', 'tag', 'created', 'updated', 'todo', 'resource', 'contains', 'reminderorder', 'remindertime', 'reminderdonetime'] as const;

function parseTerm(tok: string): Term | null {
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
      return { kind: 'todo', value: v === 'false' ? 'false' : v === 'true' ? 'true' : '*', negate };
    }
    return value ? ({ kind: mod as Exclude<Term['kind'], 'word' | 'todo'>, value, negate } as Term) : null;
  }
  const value = unquote(tok);
  return value ? { kind: 'word', value, negate } : null;
}

/**
 * 문법: 낱말을 나란히 쓰면 AND, 대문자 OR 은 또는, NOT 이나 - 는 제외, ( ) 로 묶기.
 * 예) (회의 OR 미팅) -tag:완료,  notebook:업무 NOT (todo:true OR tag:보관)
 * 맨 앞의 any: 는 맨 바깥 단계를 OR로 바꾼다(명세 ③ §3). 닫히지 않은 괄호는 끝에서 닫은 것으로 본다.
 */
export function parseQuery(q: string): ParsedQuery {
  const tokens = tokenize(q.trim());
  let any = false;
  const rest: string[] = [];
  for (const t of tokens) {
    if (t.toLowerCase() === 'any:') any = true;
    else rest.push(t);
  }
  const terms: Term[] = [];
  let i = 0;
  const peek = () => rest[i];

  const parseOr = (top: boolean): Expr => {
    const items: Expr[] = [parseAnd(top)];
    while (peek() === 'OR') {
      i++;
      items.push(parseAnd(top));
    }
    const nonEmpty = items.filter((x) => !(x.op !== 'term' && x.op !== 'not' && x.items.length === 0));
    return nonEmpty.length === 1 ? nonEmpty[0] : { op: 'or', items: nonEmpty };
  };
  const parseAnd = (top: boolean): Expr => {
    const items: Expr[] = [];
    while (i < rest.length && peek() !== ')' && peek() !== 'OR') {
      if (peek() === 'AND') {
        i++;
        continue;
      }
      const u = parseUnary();
      if (u) items.push(u);
    }
    if (items.length === 1) return items[0];
    return { op: top && any ? 'or' : 'and', items };
  };
  const parseUnary = (): Expr | null => {
    const t = rest[i++];
    if (t === 'NOT' || t === '-') {
      if (i >= rest.length || peek() === ')' || peek() === 'OR') return null;
      const inner = parseUnary();
      return inner && { op: 'not', item: inner };
    }
    if (t === '(') {
      const e = parseOr(false);
      if (peek() === ')') i++;
      return e;
    }
    if (t === ')') return null;
    const term = parseTerm(t);
    if (!term) return null;
    terms.push(term);
    return { op: 'term', term };
  };

  const items: Expr[] = [];
  while (i < rest.length) {
    items.push(parseOr(true));
    if (peek() === ')') i++; // 짝 없는 닫는 괄호는 무시
  }
  const root: Expr = items.length === 1 ? items[0] : { op: any ? 'or' : 'and', items };
  return { any, terms, root };
}

export interface SearchContext {
  now: number;
  notebookName(guid: string): string;
  notebookStack(guid: string): string | null;
  tagName(guid: string): string;
  /** 노트에 든 작업 수 (contains:task 등). 없으면 작업이 없는 것으로 본다 */
  tasksOf?(noteGuid: string): { open: number; done: number };
  /** 노트에 연결된 일정이 있는지 (contains:calendarEvent) */
  hasEvent?(noteGuid: string): boolean;
  /** 첨부에서 뽑은 글 (사진·PDF 글자 인식, 녹음 받아쓰기 — AI). 있으면 단어 검색에 포함한다 */
  attachmentText?(hash: string): string | undefined;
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
  const rel = /^(day|week|month|year)(?:([-+])(\d+))?$/i.exec(value);
  if (!rel) return null;
  const n = Number(rel[3] ?? 0) * (rel[2] === '+' ? -1 : 1);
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
      return (
        textMatches(note.title, term.value) ||
        textMatches(note.contentText, term.value) ||
        // 일기: 장소·함께한 사람으로도 찾는다
        (!!note.diary && [note.diary.placeName, ...(Array.isArray(note.diary.people) ? note.diary.people : [])].some((x) => typeof x === 'string' && !!x && textMatches(x, term.value))) ||
        (note.resources ?? []).some((r) => textMatches(r.fileName, term.value) || textMatches(ctx.attachmentText?.(r.hash) ?? '', term.value))
      );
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
    case 'contains': {
      const v = term.value.toLowerCase();
      const t = ctx.tasksOf?.(note.guid) ?? { open: 0, done: 0 };
      if (v === 'task') return t.open + t.done > 0;
      if (v === 'taskcompleted') return t.done > 0;
      if (v === 'tasknotcompleted') return t.open > 0;
      if (v === 'calendarevent') return ctx.hasEvent?.(note.guid) ?? false;
      if (v === 'entodo') return note.hasTodo;
      return true; // 아직 모르는 값은 조건에서 뺀다
    }
    case 'reminderorder':
    case 'remindertime':
    case 'reminderdonetime': {
      const a = note.attributes;
      const field = term.kind === 'reminderorder' ? a.reminderOrder : term.kind === 'remindertime' ? a.reminderTime : a.reminderDoneTime;
      if (field == null) return false;
      if (term.value === '*') return true;
      const t = resolveDate(term.value, ctx.now);
      return t == null || field >= t;
    }
  }
}

function evalExpr(e: Expr, note: Note, ctx: SearchContext): boolean {
  switch (e.op) {
    case 'term':
      return termMatches(e.term, note, ctx) !== e.term.negate;
    case 'not':
      return !evalExpr(e.item, note, ctx);
    case 'and':
      return e.items.every((x) => evalExpr(x, note, ctx));
    case 'or':
      return e.items.length === 0 || e.items.some((x) => evalExpr(x, note, ctx));
  }
}

export function matchNote(q: ParsedQuery, note: Note, ctx: SearchContext): boolean {
  return evalExpr(q.root, note, ctx);
}

/** 제외(-·NOT)가 아닌 낱말들: 본문에서 표시하거나 찾아갈 글 */
function wantedWords(e: Expr, not = false): string[] {
  if (e.op === 'not') return wantedWords(e.item, !not);
  if (e.op !== 'term') return e.items.flatMap((x) => wantedWords(x, not));
  return e.term.kind === 'word' && e.term.negate === not ? [e.term.value.replace(/\*$/, '')].filter(Boolean) : [];
}

interface TextNode { text?: string; content?: TextNode[] }
/** 본문에 직접 쓴 글자만, 문단마다 줄을 바꿔 (노트 안 찾기 findMatches가 찾을 수 있는 것과 같게) */
function typedText(n: unknown): string {
  const kids = (n as TextNode | null)?.content;
  if (!Array.isArray(kids)) return '';
  return kids.map((k) => (typeof k?.text === 'string' ? k.text : `\n${typedText(k)}\n`)).join('');
}

/**
 * 검색 결과를 눌러 노트를 열 때 본문에서 찾아갈 글.
 * 친 낱말들이 본문에 그대로 이어져 있으면 그 구절, 아니면 본문에 든 첫 낱말.
 * 제목·태그·첨부, 본문 속 작업·노트 링크의 제목으로만 걸린 노트는 찾아갈 글자가 없으므로 null.
 */
export function findTarget(query: string, content: unknown): string | null {
  const bodyText = typedText(content);
  const words = wantedWords(parseQuery(query).root);
  const phrase = words.join(' ');
  return [phrase, ...words].find((w) => !!w && textMatches(bodyText, w)) ?? null;
}
