import { matchNote, parseQuery, type SearchContext } from '@core/search';
import type { Note } from '@core/types';
import { activeNotes, get } from './store';

export function searchNotes(query: string): Note[] {
  const q = parseQuery(query);
  const ctx: SearchContext = {
    now: Date.now(),
    notebookName: (g) => get('notebook', g)?.name ?? '',
    notebookStack: (g) => get('notebook', g)?.stack ?? null,
    tagName: (g) => get('tag', g)?.name ?? '',
  };
  return activeNotes().filter((n) => matchNote(q, n, ctx));
}
