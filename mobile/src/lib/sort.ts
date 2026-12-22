import { noteTitle } from '@core/diary';
import type { Note } from '@core/types';
import { getSetting, setSetting } from './store';

/** 노트 정렬 (실물 Evernote 휴대폰: 수정한 날짜 · 만든 날짜 · 제목 · 리마인더 날짜, 같은 항목을 다시 누르면 방향이 바뀜) */
export type SortKey = 'updated' | 'created' | 'title' | 'reminder';
export const SORT_LABEL: Record<SortKey, string> = { updated: '수정한 날짜', created: '만든 날짜', title: '제목', reminder: '리마인더 날짜' };
export type SortDir = 'asc' | 'desc';
export const getSort = () => getSetting<SortKey>('sort') ?? 'updated';
/** 기본 방향: 날짜는 최근 것부터, 제목·리마인더는 앞에서부터 */
export const defaultDir = (k: SortKey): SortDir => (k === 'title' || k === 'reminder' ? 'asc' : 'desc');
export const getSortDir = (): SortDir => getSetting<SortDir>('sortDir') ?? defaultDir(getSort());
export function setSort(k: SortKey) {
  if (k === getSort()) setSetting('sortDir', getSortDir() === 'asc' ? 'desc' : 'asc');
  else {
    setSetting('sort', k);
    setSetting('sortDir', null);
  }
}

export function sortNotes(notes: Note[], key: SortKey = getSort(), dir: SortDir = key === getSort() ? getSortDir() : defaultDir(key)): Note[] {
  const out = [...notes];
  const sign = dir === 'asc' ? 1 : -1;
  if (key === 'title') out.sort((a, b) => sign * (noteTitle(a)).localeCompare(noteTitle(b), 'ko'));
  else if (key === 'reminder') {
    const r = (n: Note) => n.attributes.reminderTime ?? n.attributes.reminderOrder ?? null;
    out.sort((a, b) => { const x = r(a), y = r(b); if (x == null) return y == null ? b.updated - a.updated : 1; if (y == null) return -1; return sign * (x - y); });
  } else out.sort((a, b) => sign * (a[key] - b[key]));
  return out;
}
