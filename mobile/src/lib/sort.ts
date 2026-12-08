import type { Note } from '@core/types';
import { getSetting, setSetting } from './store';

export type SortKey = 'updated' | 'created' | 'title';
export const SORT_LABEL: Record<SortKey, string> = { updated: '수정한 날짜', created: '만든 날짜', title: '제목' };
export const getSort = () => getSetting<SortKey>('sort') ?? 'updated';
export const setSort = (k: SortKey) => setSetting('sort', k);

export function sortNotes(notes: Note[], key: SortKey = getSort()): Note[] {
  const out = [...notes];
  if (key === 'title') out.sort((a, b) => (a.title || '제목 없음').localeCompare(b.title || '제목 없음', 'ko'));
  else out.sort((a, b) => b[key] - a[key]);
  return out;
}
