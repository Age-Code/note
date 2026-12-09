/**
 * 노트 목록 필터 (Evernote 노트 목록의 깔때기: 태그 · 위치 · 만든/고친 날짜 · 포함).
 * 검색어 문법(core/search.ts)과 따로, 지금 보는 목록 위에 겹쳐 거른다.
 */
import type { Guid, Note } from './types';

export type DatePreset = 'today' | 'yesterday' | 'week' | 'month' | 'year';
export const DATE_PRESETS: { id: DatePreset; label: string }[] = [
  { id: 'today', label: '오늘' },
  { id: 'yesterday', label: '어제' },
  { id: 'week', label: '지난 7일' },
  { id: 'month', label: '지난 30일' },
  { id: 'year', label: '올해' },
];

export type ContainsKey = 'images' | 'pdf' | 'audio' | 'documents' | 'files' | 'checklist' | 'tasks' | 'reminders' | 'encrypted' | 'links' | 'webclip';
export const CONTAINS: { id: ContainsKey; label: string }[] = [
  { id: 'images', label: '이미지' },
  { id: 'pdf', label: 'PDF' },
  { id: 'audio', label: '녹음·오디오' },
  { id: 'documents', label: '문서 (오피스·텍스트)' },
  { id: 'files', label: '첨부 파일' },
  { id: 'checklist', label: '체크리스트' },
  { id: 'tasks', label: '작업' },
  { id: 'reminders', label: '리마인더' },
  { id: 'encrypted', label: '암호화된 글' },
  { id: 'links', label: '링크' },
  { id: 'webclip', label: '웹 클립' },
];

export interface NoteFilter {
  tags: Guid[];
  located: { kind: 'notebook' | 'stack'; id: string } | null;
  created: DatePreset | null;
  updated: DatePreset | null;
  contains: ContainsKey[];
}

export const EMPTY_FILTER: NoteFilter = { tags: [], located: null, created: null, updated: null, contains: [] };

export const filterCount = (f: NoteFilter) => f.tags.length + (f.located ? 1 : 0) + (f.created ? 1 : 0) + (f.updated ? 1 : 0) + f.contains.length;

/** 날짜 범위 [from, to) — 이 기기 시간대 기준 */
export function presetRange(p: DatePreset, now = Date.now()): [number, number] {
  const d = new Date(now);
  const today = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const day = 86_400_000;
  switch (p) {
    case 'today': return [today, Infinity];
    case 'yesterday': return [today - day, today];
    case 'week': return [today - 6 * day, Infinity];
    case 'month': return [today - 29 * day, Infinity];
    case 'year': return [new Date(d.getFullYear(), 0, 1).getTime(), Infinity];
  }
}

const DOC_MIME = /^(application\/(msword|vnd\.openxmlformats|vnd\.ms-|vnd\.oasis|rtf)|text\/)/;

export interface FilterCtx {
  now?: number;
  notebookStack(guid: Guid): string | null;
  /** 태그와 그 하위 태그 guid */
  withChildren(tag: Guid): Set<Guid>;
  hasTasks(note: Guid): boolean;
}

export function contains(n: Note, k: ContainsKey, ctx: FilterCtx): boolean {
  const res = n.resources ?? [];
  switch (k) {
    case 'images': return res.some((r) => r.mime.startsWith('image/'));
    case 'pdf': return res.some((r) => r.mime === 'application/pdf');
    case 'audio': return res.some((r) => r.mime.startsWith('audio/'));
    case 'documents': return res.some((r) => DOC_MIME.test(r.mime));
    case 'files': return res.some((r) => !r.mime.startsWith('image/'));
    case 'checklist': return n.hasTodo;
    case 'tasks': return ctx.hasTasks(n.guid);
    case 'reminders': return n.attributes.reminderOrder != null;
    case 'encrypted': return JSON.stringify(n.content ?? '').includes('"type":"encrypted"');
    case 'links': return /"type":"(link|linkCard|noteLink)"/.test(JSON.stringify(n.content ?? ''));
    case 'webclip': return n.attributes.source === 'web.clip' || !!n.attributes.sourceURL;
  }
}

export function applyFilter(notes: Note[], f: NoteFilter, ctx: FilterCtx): Note[] {
  if (!filterCount(f)) return notes;
  const now = ctx.now ?? Date.now();
  const tagSets = f.tags.map((t) => ctx.withChildren(t));
  const cr = f.created ? presetRange(f.created, now) : null;
  const up = f.updated ? presetRange(f.updated, now) : null;
  return notes.filter((n) => {
    if (tagSets.some((s) => !n.tagGuids.some((g) => s.has(g)))) return false;
    if (f.located?.kind === 'notebook' && n.notebookGuid !== f.located.id) return false;
    if (f.located?.kind === 'stack' && ctx.notebookStack(n.notebookGuid) !== f.located.id) return false;
    if (cr && !(n.created >= cr[0] && n.created < cr[1])) return false;
    if (up && !(n.updated >= up[0] && n.updated < up[1])) return false;
    return f.contains.every((k) => contains(n, k, ctx));
  });
}

/** 필터를 검색어로 (저장한 검색으로 남길 때) */
export function filterToQuery(f: NoteFilter, names: { tag(g: Guid): string; notebook(g: Guid): string }): string {
  const q = (s: string) => (/[\s"]/.test(s) ? `"${s.replace(/"/g, '')}"` : s);
  const parts: string[] = [];
  for (const t of f.tags) parts.push(`tag:${q(names.tag(t))}`);
  if (f.located?.kind === 'notebook') parts.push(`notebook:${q(names.notebook(f.located.id))}`);
  if (f.located?.kind === 'stack') parts.push(`stack:${q(f.located.id)}`);
  const rel: Record<DatePreset, string> = { today: 'day', yesterday: 'day-1', week: 'day-6', month: 'day-29', year: 'year' };
  if (f.created) parts.push(`created:${rel[f.created]}`);
  if (f.updated) parts.push(`updated:${rel[f.updated]}`);
  const res: Partial<Record<ContainsKey, string>> = { images: 'resource:image/*', pdf: 'resource:application/pdf', audio: 'resource:audio/*', checklist: 'todo:*', tasks: 'contains:task', reminders: 'reminderOrder:*' };
  for (const k of f.contains) if (res[k]) parts.push(res[k]!);
  return parts.join(' ');
}

/** 고정한 노트를 앞으로 (고정한 순서: 나중에 고정한 것이 위) */
export function pinnedFirst(notes: Note[]): { pinned: Note[]; rest: Note[] } {
  const pinned = notes.filter((n) => n.attributes.pinned != null).sort((a, b) => (b.attributes.pinned ?? 0) - (a.attributes.pinned ?? 0));
  return { pinned, rest: notes.filter((n) => n.attributes.pinned == null) };
}
