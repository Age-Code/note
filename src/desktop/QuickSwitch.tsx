/**
 * 빠른 전환 (Evernote 데스크톱 편집 › 전환… Ctrl+Q): 입력 한 줄만 뜨고, 치는 대로 노트·노트북·태그 이름이 아래에 나온다.
 * 고르면 그 노트를 열거나 그 노트북·태그 목록으로 간다. 검색 창(Ctrl+K)과 달리 이름만 빠르게 찾는다.
 */
import { noteTitle } from '../core/diary';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, FileText, Hash } from 'lucide-react';
import { db } from '../db/db';
import type { View } from '../ui/view';

interface Row { key: string; icon: React.ReactNode; title: string; sub?: string; run(): void }

/** 이름이 검색어로 시작하면 앞, 들어 있으면 뒤. 없으면 -1 */
export function switchScore(name: string, q: string): number {
  const a = name.toLowerCase();
  const b = q.toLowerCase();
  if (!b) return -1;
  if (a.startsWith(b)) return 0;
  return a.includes(b) ? 1 : -1;
}

export function QuickSwitch({ onClose, openNote, setView }: { onClose(): void; openNote(guid: string): void; setView(v: View): void }) {
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const data = useLiveQuery(async () => ({
    notes: await db.notes.filter((n) => n.active).toArray(),
    notebooks: await db.notebooks.toArray(),
    tags: await db.tags.toArray(),
  }), []);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => setIdx(0), [q]);

  const rows = useMemo<Row[]>(() => {
    const term = q.trim();
    if (!data || !term) return [];
    const done = (f: () => void) => () => { onClose(); f(); };
    const nbName = new Map(data.notebooks.map((n) => [n.guid, n.name]));
    const pick = <T,>(list: T[], name: (t: T) => string, updated: (t: T) => number) =>
      list.map((t) => ({ t, s: switchScore(name(t), term) })).filter((x) => x.s >= 0).sort((a, b) => a.s - b.s || updated(b.t) - updated(a.t)).map((x) => x.t);
    const notes = pick(data.notes, (n) => noteTitle(n), (n) => n.updated).slice(0, 8)
      .map((n): Row => ({ key: n.guid, icon: <FileText size={15} />, title: noteTitle(n), sub: nbName.get(n.notebookGuid), run: done(() => openNote(n.guid)) }));
    const nbs = pick(data.notebooks, (n) => n.name, () => 0).slice(0, 4)
      .map((n): Row => ({ key: `nb:${n.guid}`, icon: <BookOpen size={15} />, title: n.name, sub: '노트북', run: done(() => setView({ type: 'notebook', guid: n.guid })) }));
    const tags = pick(data.tags, (t) => t.name, () => 0).slice(0, 4)
      .map((t): Row => ({ key: `tag:${t.guid}`, icon: <Hash size={15} />, title: t.name, sub: '태그', run: done(() => setView({ type: 'tag', guid: t.guid })) }));
    return [...notes, ...nbs, ...tags];
  }, [data, q]); // eslint-disable-line react-hooks/exhaustive-deps

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(rows.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); rows[idx]?.run(); }
  };

  return createPortal(
    <div className="sn-backdrop fixed inset-0 z-[900]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-label="빠른 전환" className="mx-auto mt-[30vh] w-[766px] max-w-[calc(100vw-48px)] overflow-hidden rounded-lg border border-line bg-editor shadow-pop">
        <input
          ref={input}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKey}
          placeholder="다음으로 전환..."
          aria-label="다음으로 전환"
          className="h-[49px] w-full bg-transparent px-4 text-[15px] text-ink outline-none placeholder:text-ink-3"
        />
        {rows.length > 0 && (
          <ul role="listbox" className="max-h-[50vh] overflow-y-auto border-t border-line p-1.5">
            {rows.map((r, i) => (
              <li key={r.key} role="option" aria-selected={i === idx}>
                <button onMouseEnter={() => setIdx(i)} onClick={r.run} className={`flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[14px] text-ink ${i === idx ? 'bg-surface' : ''}`}>
                  <span className="shrink-0 text-ink-2">{r.icon}</span>
                  <span className="min-w-0 truncate">{r.title}</span>
                  {r.sub && <span className="ml-auto shrink-0 truncate pl-3 text-[12px] text-ink-3">{r.sub}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
        {q.trim() && data && rows.length === 0 && <p className="border-t border-line px-4 py-3 text-[13px] text-ink-3">일치하는 노트·노트북·태그가 없습니다.</p>}
      </div>
    </div>,
    document.body,
  );
}
