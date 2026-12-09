/**
 * 노트 목록 보기 상태 (정렬 방향 · 필터). 목록과 앱(키보드 이동)이 같은 값을 보도록 모듈 하나에 둔다.
 * 정렬 방향은 브라우저에 남기고, 필터는 다른 목록으로 가면 비운다(NoteList).
 */
import { useSyncExternalStore } from 'react';
import { EMPTY_FILTER, type NoteFilter } from '../core/noteFilter';
import type { GroupBy } from '../core/noteGroups';

export type SortDir = 'desc' | 'asc';
/** 보기 옵션 › 미리보기에 보일 것 (Evernote: 사진·본문·태그·리마인더·작업·노트북·수정한 날짜·만든 날짜) */
export interface ListShow { image: boolean; body: boolean; tags: boolean; reminders: boolean; tasks: boolean; notebook: boolean; date: boolean; created: boolean }
export const DEFAULT_SHOW: ListShow = { image: true, body: true, tags: true, reminders: true, tasks: true, notebook: true, date: true, created: false };
interface ListPrefs { dir: SortDir; filter: NoteFilter; show: ListShow; group: GroupBy }

const loadJson = <T,>(k: string, d: T, ok: (v: unknown) => boolean): T => {
  try { const v = JSON.parse(localStorage.getItem(k) ?? 'null'); return ok(v) ? (v as T) : d; } catch { return d; }
};
const loadShow = (): ListShow => {
  const v = loadJson<Partial<ListShow>>('sn.list.show', {}, (x) => !!x && typeof x === 'object');
  return Object.fromEntries((Object.keys(DEFAULT_SHOW) as (keyof ListShow)[]).map((k) => [k, typeof v[k] === 'boolean' ? v[k] : DEFAULT_SHOW[k]])) as unknown as ListShow;
};

const loadDir = (): SortDir => {
  try { return localStorage.getItem('sn.sortDir') === '"asc"' ? 'asc' : 'desc'; } catch { return 'desc'; }
};
let state: ListPrefs = { dir: loadDir(), filter: EMPTY_FILTER, show: loadShow(), group: loadJson<GroupBy>('sn.list.group', 'none', (x) => x === 'none' || x === 'date' || x === 'notebook') };
const subs = new Set<() => void>();

export function setListPrefs(patch: Partial<ListPrefs>) {
  state = { ...state, ...patch };
  try {
    if (patch.dir) localStorage.setItem('sn.sortDir', JSON.stringify(patch.dir));
    if (patch.show) localStorage.setItem('sn.list.show', JSON.stringify(patch.show));
    if (patch.group) localStorage.setItem('sn.list.group', JSON.stringify(patch.group));
  } catch { /* 사생활 보호 모드 */ }
  subs.forEach((f) => f());
}

export function useListPrefs(): ListPrefs {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);
}
