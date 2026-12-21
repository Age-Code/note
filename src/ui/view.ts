import type { Guid } from '../core/types';

export type View =
  | { type: 'all' }
  | { type: 'notebook'; guid: Guid }
  | { type: 'stack'; name: string }
  | { type: 'tag'; guid: Guid }
  | { type: 'trash' }
  | { type: 'shared'; open?: { owner: string; guid: Guid } }
  | { type: 'search'; query: string; savedGuid?: Guid }
  | { type: 'tasks' }
  | { type: 'calendar' }
  | { type: 'diary' }
  | { type: 'home' }
  | { type: 'templates' }
  | { type: 'files' }
  | { type: 'space'; id: string }
  | { type: 'notebooks' }
  | { type: 'tags' };

export type SortKey = 'updated' | 'created' | 'title';
export type ListMode = 'snippets' | 'cards' | 'side' | 'top';

export function relTime(t: number, now = Date.now()): string {
  const diff = now - t;
  const m = Math.floor(diff / 60000);
  if (m < 1) return '방금';
  if (m < 60) return `${m}분 전`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}시간 전`;
  const d = new Date(t);
  const today = new Date(now);
  const y = new Date(now - 86400000);
  if (d.toDateString() === y.toDateString()) return '어제';
  if (d.getFullYear() === today.getFullYear()) return `${d.getMonth() + 1}월 ${d.getDate()}일`;
  return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`;
}
