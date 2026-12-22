/** 바로가기 한 줄 정보·아이콘 (바로가기 탭·내 위젯 공용) */
import { noteTitle } from '@core/diary';
import { router } from 'expo-router';
import { Book, FileText, Layers, Search, Tag as TagIcon } from 'lucide-react-native';
import type { Shortcut } from '@core/types';
import { activeNotes, get } from '../lib/store';
import { openNote } from './kit';

export function shortcutInfo(sc: Shortcut): { label: string; kind: Shortcut['kind']; count?: number; open(): void } | null {
  const notes = activeNotes();
  if (sc.kind === 'note') { const n = get('note', sc.id); return n?.active ? { label: noteTitle(n), kind: 'note', open: () => openNote(n.guid) } : null; }
  if (sc.kind === 'notebook') { const nb = get('notebook', sc.id); return nb ? { label: nb.name, kind: 'notebook', count: notes.filter((n) => n.notebookGuid === nb.guid).length, open: () => router.push({ pathname: '/notebook/[guid]', params: { guid: nb.guid } }) } : null; }
  if (sc.kind === 'tag') { const tag = get('tag', sc.id); return tag ? { label: tag.name, kind: 'tag', count: notes.filter((n) => n.tagGuids.includes(tag.guid)).length, open: () => router.push({ pathname: '/tag/[guid]', params: { guid: tag.guid } }) } : null; }
  if (sc.kind === 'search') { const s = get('search', sc.id); return s ? { label: s.name, kind: 'search', open: () => router.push({ pathname: '/search', params: { q: s.query } }) } : null; }
  return null;
}

export function ShortcutIcon({ kind, color }: { kind: Shortcut['kind']; color: string }) {
  if (kind === 'note') return <FileText size={19} color={color} />;
  if (kind === 'notebook') return <Book size={19} color={color} />;
  if (kind === 'tag') return <TagIcon size={19} color={color} />;
  if (kind === 'stack') return <Layers size={19} color={color} />;
  return <Search size={19} color={color} />;
}

