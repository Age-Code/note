import { matchNote, parseQuery, type SearchContext } from '@core/search';
import type { Note } from '@core/types';
import { activeNotes, all, get } from './store';
import { aiTexts } from './ai';

export function searchNotes(query: string): Note[] {
  const q = parseQuery(query);
  // 'contains:task' 같은 조건은 노트마다 묻는다: 작업·일정 전체를 노트마다 훑지 않게 처음 물을 때 한 번 모아 둔다
  let taskCount: Map<string, { open: number; done: number }> | null = null;
  let eventNotes: Set<string> | null = null;
  const ctx: SearchContext = {
    now: Date.now(),
    notebookName: (g) => get('notebook', g)?.name ?? '',
    notebookStack: (g) => get('notebook', g)?.stack ?? null,
    tagName: (g) => get('tag', g)?.name ?? '',
    tasksOf: (g) => {
      if (!taskCount) {
        taskCount = new Map();
        for (const t of all('task')) {
          if (!t.noteGuid) continue;
          const c = taskCount.get(t.noteGuid) ?? { open: 0, done: 0 };
          if (t.completed) c.done++;
          else c.open++;
          taskCount.set(t.noteGuid, c);
        }
      }
      return taskCount.get(g) ?? { open: 0, done: 0 };
    },
    hasEvent: (g) => (eventNotes ??= new Set(all('event').map((e) => e.noteGuid).filter((x): x is string => !!x))).has(g),
    attachmentText: (h) => aiTexts().text(h),
  };
  return activeNotes().filter((n) => matchNote(q, n, ctx));
}
