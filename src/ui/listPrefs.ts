/**
 * 노트 목록 보기 상태 (정렬 방향 · 필터). 목록과 앱(키보드 이동)이 같은 값을 보도록 모듈 하나에 둔다.
 * 정렬 방향은 브라우저에 남기고, 필터는 다른 목록으로 가면 비운다(NoteList).
 */
import { useSyncExternalStore } from 'react';
import { EMPTY_FILTER, type NoteFilter } from '../core/noteFilter';

export type SortDir = 'desc' | 'asc';
interface ListPrefs { dir: SortDir; filter: NoteFilter }

const loadDir = (): SortDir => {
  try { return localStorage.getItem('sn.sortDir') === '"asc"' ? 'asc' : 'desc'; } catch { return 'desc'; }
};
let state: ListPrefs = { dir: loadDir(), filter: EMPTY_FILTER };
const subs = new Set<() => void>();

export function setListPrefs(patch: Partial<ListPrefs>) {
  state = { ...state, ...patch };
  if (patch.dir) try { localStorage.setItem('sn.sortDir', JSON.stringify(patch.dir)); } catch { /* 사생활 보호 모드 */ }
  subs.forEach((f) => f());
}

export function useListPrefs(): ListPrefs {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);
}
