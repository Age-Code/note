/**
 * 검색 창 — Evernote 웹의 가운데 큰 검색 상자처럼: 위 입력칸, 범위 칩(홈·작업·캘린더·노트북·태그·노트…),
 * 비었을 땐 지난 7일 동안 본·고친 노트, 입력하면 바로 'AI 비서에게 묻기' · '이 제목으로 새 노트' · 가장 맞는 노트.
 * Enter = 검색 결과 화면, ↑↓ = 고르기.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, CalendarDays, CheckCircle2, FileText, Hash, Home, LayoutTemplate, Paperclip, Plus, Search, Sparkles, Trash2, Users, X } from 'lucide-react';
import { db } from '../db/db';
import { matchNote, parseQuery } from '../core/search';
import { relTime, type View } from './view';
import { keyLabel } from '../desktop/platform';

export interface SearchDialogActions {
  search(q: string): void;
  openNote(guid: string): void;
  newNote(title: string): void;
  setView(v: View): void;
  ask?(q: string): void;
}

const SCOPES: { label: string; icon: React.ReactNode; view: View }[] = [
  { label: '홈', icon: <Home size={14} />, view: { type: 'home' } },
  { label: '작업', icon: <CheckCircle2 size={14} />, view: { type: 'tasks' } },
  { label: '캘린더', icon: <CalendarDays size={14} />, view: { type: 'calendar' } },
  { label: '노트북', icon: <BookOpen size={14} />, view: { type: 'notebooks' } },
  { label: '태그', icon: <Hash size={14} />, view: { type: 'tags' } },
  { label: '노트', icon: <FileText size={14} />, view: { type: 'all' } },
  { label: '나와 공유됨', icon: <Users size={14} />, view: { type: 'shared' } },
  { label: '템플릿', icon: <LayoutTemplate size={14} />, view: { type: 'templates' } },
  { label: '파일', icon: <Paperclip size={14} />, view: { type: 'files' } },
  { label: '휴지통', icon: <Trash2 size={14} />, view: { type: 'trash' } },
];

type Row = { key: string; icon: React.ReactNode; title: React.ReactNode; sub?: string; run(): void };

export function SearchDialog({ initial = '', actions, onClose, shared, newTab }: {
  initial?: string;
  actions: SearchDialogActions;
  onClose(): void;
  shared: boolean;
  /** 데스크톱 탭 줄 '+': Evernote '새 탭에서 열기…' 빠른 열기 (고른 것이 새 탭으로 열린다) */
  newTab?: boolean;
}) {
  const [q, setQ] = useState(initial);
  const [idx, setIdx] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const data = useLiveQuery(async () => ({
    notes: await db.notes.filter((n) => n.active).toArray(),
    notebooks: await db.notebooks.toArray(),
    tags: await db.tags.toArray(),
  }), []);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  useEffect(() => setIdx(0), [q]);

  const close = (f?: () => void) => { onClose(); f?.(); };
  const nbName = (g: string) => data?.notebooks.find((n) => n.guid === g)?.name ?? '';
  const term = q.trim();

  const rows = useMemo<Row[]>(() => {
    if (!data) return [];
    if (!term) {
      const week = Date.now() - 7 * 86_400_000;
      const fresh: Row[] = newTab ? [{ key: 'new', icon: <Plus size={15} />, title: '새 노트 만들기', run: () => close(() => actions.newNote('')) }] : [];
      return fresh.concat(data.notes.filter((n) => n.updated >= week).sort((a, b) => b.updated - a.updated).slice(0, 8)
        .map((n) => ({ key: n.guid, icon: <FileText size={15} />, title: n.title || '제목 없음', sub: `${nbName(n.notebookGuid)} · ${relTime(n.updated)}`, run: () => close(() => actions.openNote(n.guid)) })));
    }
    const out: Row[] = [];
    if (actions.ask) out.push({ key: 'ask', icon: <Sparkles size={15} className="text-primary" />, title: <>AI 비서에게 묻기 <b>“{term}”</b></>, run: () => close(() => actions.ask!(term)) });
    out.push({ key: 'new', icon: <Plus size={15} />, title: <>“{term}” 제목으로 새 노트 만들기</>, run: () => close(() => actions.newNote(term)) });
    const pq = parseQuery(term);
    const nbMap = new Map(data.notebooks.map((n) => [n.guid, n]));
    const tagMap = new Map(data.tags.map((t) => [t.guid, t]));
    const ctx = {
      now: Date.now(),
      notebookName: (g: string) => nbMap.get(g)?.name ?? '',
      notebookStack: (g: string) => nbMap.get(g)?.stack ?? null,
      tagName: (g: string) => tagMap.get(g)?.name ?? '',
      tasksOf: () => ({ open: 0, done: 0 }),
      hasEvent: () => false,
      attachmentText: () => '',
    };
    const low = term.toLocaleLowerCase();
    const hits = data.notes.filter((n) => matchNote(pq, n, ctx))
      .sort((a, b) => Number((b.title || '').toLocaleLowerCase().includes(low)) - Number((a.title || '').toLocaleLowerCase().includes(low)) || b.updated - a.updated)
      .slice(0, 7);
    for (const n of hits) out.push({ key: n.guid, icon: <FileText size={15} />, title: n.title || '제목 없음', sub: nbName(n.notebookGuid), run: () => close(() => actions.openNote(n.guid)) });
    for (const nb of data.notebooks.filter((n) => n.name.toLocaleLowerCase().includes(low)).slice(0, 3))
      out.push({ key: `nb:${nb.guid}`, icon: <BookOpen size={15} />, title: nb.name, sub: '노트북', run: () => close(() => actions.setView({ type: 'notebook', guid: nb.guid })) });
    for (const t of data.tags.filter((x) => x.name.toLocaleLowerCase().includes(low)).slice(0, 3))
      out.push({ key: `tag:${t.guid}`, icon: <Hash size={15} />, title: t.name, sub: '태그', run: () => close(() => actions.setView({ type: 'tag', guid: t.guid })) });
    return out;
  }, [data, term, actions, newTab]);

  const firstHit = rows.findIndex((r) => r.key !== 'ask' && r.key !== 'new');
  return createPortal(
    <div className="fixed inset-0 z-[75] flex justify-center bg-black/30 px-4 pt-[12vh] backdrop-blur-[3px]" role="dialog" aria-label={newTab ? '새 탭에서 열기' : '검색'} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="flex max-h-[72vh] w-full max-w-[900px] flex-col overflow-hidden rounded-2xl bg-editor shadow-pop ring-1 ring-line">
        <form className="flex h-[57px] shrink-0 items-center gap-3 border-b border-line px-5" onSubmit={(e) => { e.preventDefault(); if (term) close(() => actions.search(term)); }}>
          <Search size={18} className="text-ink-2" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={newTab ? '새 탭에서 열기…' : '검색하거나 질문하기…'} aria-label={newTab ? '새 탭에서 열기' : '검색어'}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Escape') { e.preventDefault(); onClose(); }
              else if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(rows.length - 1, i + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
              else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && rows[idx]) { e.preventDefault(); rows[idx].run(); }
              else if (e.key === 'Enter' && (idx > 0 || (newTab && !term)) && rows[idx]) { e.preventDefault(); rows[idx].run(); }
            }}
            className="min-w-0 flex-1 bg-transparent text-[16px] text-ink outline-none placeholder:text-ink-3" />
          {q && <button type="button" onClick={() => setQ('')} aria-label="검색어 지우기" className="rounded p-1 text-ink-2 hover:bg-surface"><X size={16} /></button>}
        </form>
        <div className="flex shrink-0 flex-wrap gap-1.5 border-b border-line px-5 py-2.5" aria-label="범위">
          {SCOPES.filter((s) => shared || s.view.type !== 'shared').map((s) => (
            <button key={s.label} type="button" onClick={() => close(() => actions.setView(s.view))} className="flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[13px] text-ink-2 ring-1 ring-line hover:bg-surface hover:text-ink">{s.icon}{s.label}</button>
          ))}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2" role="listbox" aria-label={term ? '검색 결과' : '최근 노트'}>
          <div className="px-3 pb-1 pt-1 text-[12px] font-semibold text-ink-3">{term ? (firstHit >= 0 ? '가장 맞는 것' : '맞는 노트가 없어요 · Enter로 본문까지 검색') : '지난 7일'}</div>
          {rows.map((r, i) => (
            <button key={r.key} role="option" aria-selected={i === idx} onMouseEnter={() => setIdx(i)} onClick={r.run}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left ${i === idx ? 'bg-surface' : ''}`}>
              <span className="shrink-0 text-ink-2">{r.icon}</span>
              <span className="min-w-0 flex-1 truncate text-[14px] text-ink">{r.title}</span>
              {r.sub && <span className="shrink-0 truncate text-[12px] text-ink-3">{r.sub}</span>}
            </button>
          ))}
          {!term && rows.length === 0 && <div className="px-3 py-6 text-[13px] text-ink-3">최근 7일 동안 고친 노트가 없어요.</div>}
        </div>
        <div className="flex shrink-0 items-center gap-4 border-t border-line px-5 py-2 text-[12px] text-ink-3">
          <span>↑↓ 고르기</span><span>↵ 열기{newTab ? ' (새 탭)' : ' · 검색'}</span><span>{keyLabel('⌘↵', 'Ctrl+↵')} 고른 것 열기</span><span>Esc 닫기</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
