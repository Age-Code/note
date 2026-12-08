import { matchNote, parseQuery, type SearchContext } from '@core/search';
import type { Note } from '@core/types';
import { activeNotes, all, get } from './store';
import { aiTexts } from './ai';

export function searchNotes(query: string): Note[] {
  const q = parseQuery(query);
  const ctx: SearchContext = {
    now: Date.now(),
    notebookName: (g) => get('notebook', g)?.name ?? '',
    notebookStack: (g) => get('notebook', g)?.stack ?? null,
    tagName: (g) => get('tag', g)?.name ?? '',
    tasksOf: (g) => {
      const c = { open: 0, done: 0 };
      for (const t of all('task')) if (t.noteGuid === g) t.completed ? c.done++ : c.open++;
      return c;
    },
    hasEvent: (g) => all('event').some((e) => e.noteGuid === g),
    attachmentText: (h) => aiTexts().text(h),
  };
  return activeNotes().filter((n) => matchNote(q, n, ctx));
}
