/**
 * 템플릿·데일리 노트 규칙 (명세 00 '정리 체계' 템플릿, ③ §9 Daily note: 자동 생성·템플릿·노트북).
 * 화면과 무관한 순수 함수라 웹·모바일이 같이 쓴다.
 *
 * - 기본 갤러리는 앱에 들어 있는 템플릿(동기화하지 않음, id가 'builtin:'으로 시작).
 * - 내 템플릿은 NoteTemplate 객체로 동기화한다.
 * - 제목·본문의 {{날짜}} {{요일}} {{시각}} {{어제}} {{내일}}은 노트를 만들 때 그날 값으로 바꾼다.
 * - 데일리 노트는 attributes.source = 'daily.note', subjectDate = 그날 0시(로컬)로 표시해 날짜마다 하나를 찾는다.
 */
import { summarize } from './content';
import type { Guid, Note, NoteTemplate, Pref } from './types';

type PM = { type: string; attrs?: Record<string, unknown>; content?: PM[]; text?: string; marks?: { type: string }[] };

// ── 본문을 짧게 쓰기 위한 도우미 ──
const t = (text: string, bold = false): PM => (bold ? { type: 'text', text, marks: [{ type: 'bold' }] } : { type: 'text', text });
const p = (...parts: (string | PM)[]): PM => ({ type: 'paragraph', content: parts.length ? parts.map((x) => (typeof x === 'string' ? t(x) : x)).filter((x) => x.text !== '') : undefined });
const h = (level: 1 | 2 | 3, text: string): PM => ({ type: 'heading', attrs: { level }, content: [t(text)] });
const todo = (...items: string[]): PM => ({ type: 'taskList', content: items.map((x) => ({ type: 'taskItem', attrs: { checked: false }, content: [p(x)] })) });
const ul = (...items: string[]): PM => ({ type: 'bulletList', content: items.map((x) => ({ type: 'listItem', content: [p(x)] })) });
const ol = (...items: string[]): PM => ({ type: 'orderedList', attrs: { start: 1 }, content: items.map((x) => ({ type: 'listItem', content: [p(x)] })) });
const hr = (): PM => ({ type: 'horizontalRule' });
const cell = (text: string, header = false): PM => ({ type: header ? 'tableHeader' : 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null }, content: [p(text)] });
const table = (head: string[], rows: string[][]): PM => ({
  type: 'table',
  content: [{ type: 'tableRow', content: head.map((x) => cell(x, true)) }, ...rows.map((r) => ({ type: 'tableRow', content: r.map((x) => cell(x)) }))],
});
const doc = (...content: PM[]): PM => ({ type: 'doc', content });

export interface BuiltinTemplate {
  id: string;
  name: string;
  category: string;
  description: string;
  title: string;
  content: unknown;
}

/** 기본 갤러리 — 문구는 이 앱에서 새로 쓴 것 */
export const BUILTIN_TEMPLATES: BuiltinTemplate[] = [
  {
    id: 'builtin:daily',
    name: '데일리 노트',
    category: '개인',
    description: '오늘 할 일, 일정, 메모, 하루 돌아보기',
    title: '{{날짜}} ({{요일}})',
    content: doc(
      h(2, '오늘의 목표'),
      p(),
      h(2, '할 일'),
      todo('', ''),
      h(2, '메모'),
      p(),
      h(2, '돌아보기'),
      ul('잘한 점: ', '아쉬운 점: ', '내일 이어서 할 것: '),
    ),
  },
  {
    id: 'builtin:meeting',
    name: '회의록',
    category: '업무',
    description: '참석자, 안건, 결정 사항, 후속 작업',
    title: '{{날짜}} 회의',
    content: doc(
      p(t('일시: ', true), '{{날짜}} {{시각}}'),
      p(t('참석자: ', true)),
      h(2, '안건'),
      ol('', ''),
      h(2, '논의 내용'),
      p(),
      h(2, '결정 사항'),
      ul(''),
      h(2, '후속 작업'),
      table(['할 일', '담당', '기한'], [['', '', ''], ['', '', '']]),
    ),
  },
  {
    id: 'builtin:weekly',
    name: '주간 계획',
    category: '개인',
    description: '이번 주 목표와 요일별 계획',
    title: '{{날짜}} 주간 계획',
    content: doc(
      h(2, '이번 주 목표'),
      todo('', '', ''),
      h(2, '요일별 계획'),
      table(['요일', '할 일', '메모'], ['월', '화', '수', '목', '금', '토', '일'].map((d) => [d, '', ''])),
      h(2, '다음 주로 넘길 것'),
      ul(''),
    ),
  },
  {
    id: 'builtin:project',
    name: '프로젝트 계획',
    category: '업무',
    description: '목표, 범위, 일정, 위험 요소',
    title: '프로젝트 계획: ',
    content: doc(
      h(2, '목표'),
      p(),
      h(2, '범위'),
      ul('포함: ', '제외: '),
      h(2, '일정'),
      table(['단계', '내용', '마감'], [['1', '', ''], ['2', '', ''], ['3', '', '']]),
      h(2, '위험 요소와 대응'),
      ul(''),
      h(2, '작업 목록'),
      todo('', ''),
    ),
  },
  {
    id: 'builtin:todo',
    name: '할 일 목록',
    category: '개인',
    description: '급한 일과 나중에 할 일을 나눈 체크리스트',
    title: '할 일 ({{날짜}})',
    content: doc(h(2, '급한 일'), todo('', ''), h(2, '이번 주'), todo('', ''), h(2, '언젠가'), todo('')),
  },
  {
    id: 'builtin:reading',
    name: '독서 노트',
    category: '학습',
    description: '책 정보, 인상 깊은 구절, 내 생각',
    title: '독서 노트: ',
    content: doc(
      p(t('저자: ', true)),
      p(t('읽은 날: ', true), '{{날짜}}'),
      h(2, '한 줄 요약'),
      p(),
      h(2, '인상 깊은 구절'),
      { type: 'blockquote', content: [p()] },
      h(2, '내 생각'),
      p(),
    ),
  },
  {
    id: 'builtin:lecture',
    name: '강의 노트',
    category: '학습',
    description: '핵심 개념, 질문, 복습할 것',
    title: '{{날짜}} 강의',
    content: doc(p(t('과목: ', true)), h(2, '핵심 개념'), ul('', ''), h(2, '질문'), ul(''), h(2, '복습'), todo('')),
  },
  {
    id: 'builtin:trip',
    name: '여행 계획',
    category: '개인',
    description: '일정표, 준비물, 예약 정보',
    title: '여행: ',
    content: doc(
      h(2, '일정'),
      table(['날짜', '장소', '할 것'], [['', '', ''], ['', '', '']]),
      h(2, '예약'),
      ul('교통: ', '숙소: '),
      h(2, '준비물'),
      todo('여권·신분증', '충전기', ''),
      h(2, '예산'),
      p(),
    ),
  },
  {
    id: 'builtin:retro',
    name: '회고',
    category: '업무',
    description: '잘된 점, 아쉬운 점, 다음에 해 볼 것',
    title: '{{날짜}} 회고',
    content: doc(h(2, '잘된 점'), ul(''), h(2, '아쉬운 점'), ul(''), hr(), h(2, '다음에 해 볼 것'), todo('')),
  },
];

export const isBuiltin = (id: string) => id.startsWith('builtin:');
export const builtinById = (id: string) => BUILTIN_TEMPLATES.find((b) => b.id === id);

// ── 날짜 값 ──
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const pad = (n: number) => String(n).padStart(2, '0');
/** 2026-12-08 */
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** 그날 0시(로컬) */
export const dayStart = (t: number | Date) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

export function templateVars(now: Date): Record<string, string> {
  const day = 86_400_000;
  return {
    날짜: isoDay(now),
    요일: WEEKDAYS[now.getDay()],
    시각: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
    어제: isoDay(new Date(dayStart(now) - day / 2)),
    내일: isoDay(new Date(dayStart(now) + day * 1.5)),
  };
}

export const VAR_HELP = '{{날짜}} {{요일}} {{시각}} {{어제}} {{내일}}';

export function fillText(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{\s*([^{}\s]+)\s*\}\}/g, (m, k: string) => vars[k] ?? m);
}

/** 본문 JSON의 글자 안 {{…}}를 바꾼 새 문서 */
export function fillContent(content: unknown, vars: Record<string, string>): unknown {
  const walk = (n: unknown): unknown => {
    if (Array.isArray(n)) return n.map(walk);
    if (!n || typeof n !== 'object') return n;
    const o = n as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) out[k] = k === 'text' && typeof v === 'string' ? fillText(v, vars) : walk(v);
    return out;
  };
  return walk(structuredClone(content));
}

/** 템플릿 → 새 노트의 제목·본문 */
export function instantiate(tpl: { title: string; content: unknown }, now = new Date()): { title: string; content: unknown } {
  const vars = templateVars(now);
  return { title: fillText(tpl.title, vars).trim().slice(0, 255), content: fillContent(tpl.content, vars) };
}

/** 노트 → 내 템플릿 (이름은 노트 제목) */
export function templateFromNote(note: Pick<Note, 'title' | 'content'>, guid: Guid, name: string, now: number): NoteTemplate {
  const content = structuredClone(note.content);
  return { guid, name: name.trim() || note.title || '이름 없는 템플릿', title: note.title, content, contentText: summarize(content).contentText, created: now, updated: now, usn: 0, dirty: true };
}

// ── 데일리 노트 ──
export const DAILY_SOURCE = 'daily.note';

export interface DailySettings {
  /** 넣을 노트북 (없거나 지워졌으면 기본 노트북) */
  notebookGuid: Guid | null;
  /** 'builtin:daily' 같은 기본 템플릿 id, 내 템플릿 guid, 또는 'blank' */
  templateId: string;
  /** 앱을 열면 오늘 노트를 미리 만들어 둔다 */
  autoCreate: boolean;
}
export const DEFAULT_DAILY: DailySettings = { notebookGuid: null, templateId: 'builtin:daily', autoCreate: false };

export const isDailyOf = (n: Note, day: number) => n.active && n.attributes.source === DAILY_SOURCE && n.attributes.subjectDate === day;

/** 그날의 데일리 노트 (여러 개면 먼저 만든 것) */
export function findDaily(notes: Note[], day: number): Note | undefined {
  return notes.filter((n) => isDailyOf(n, day)).sort((a, b) => a.created - b.created)[0];
}

// ── 공용 설정(Pref) ──
/** 키마다 정해진 guid: 기기마다 따로 만들어도 서버에서 같은 객체가 된다 */
export const PREF_GUIDS = {
  home: '7e3a0d51-0000-4000-8000-000000000001',
  scratch: '7e3a0d51-0000-4000-8000-000000000002',
  daily: '7e3a0d51-0000-4000-8000-000000000003',
  settings: '7e3a0d51-0000-4000-8000-000000000004',
} as const;
export type PrefKey = keyof typeof PREF_GUIDS;

export const makePref = (key: PrefKey, value: unknown, now: number): Pref => ({ guid: PREF_GUIDS[key], key, value, updated: now, usn: 0, dirty: true });

export function dailySettings(pref: Pref | undefined): DailySettings {
  const v = (pref?.value ?? {}) as Partial<DailySettings>;
  return { ...DEFAULT_DAILY, ...v };
}
