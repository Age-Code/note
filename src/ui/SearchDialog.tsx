/**
 * 검색 창 — Evernote 웹의 가운데 큰 검색 상자처럼: 위 입력칸, 범위 칩(홈·작업·캘린더·노트북·태그·노트…),
 * 비었을 땐 지난 7일 동안 본·고친 노트, 입력하면 바로 'AI 비서에게 묻기' · '이 제목으로 새 노트' · 가장 맞는 노트.
 * Enter = 검색 결과 화면, ↑↓ = 고르기.
 */
import { noteTitle } from '../core/diary';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, CalendarDays, CheckCircle2, CornerDownLeft, FileText, Hash, Home, LayoutTemplate, Paperclip, Plus, Search, Sparkles, Trash2, Users, X , NotebookPen } from 'lucide-react';
import { db } from '../db/db';
import { matchNote, parseQuery } from '../core/search';
import { taskCounts } from './NoteList';
import { useAi } from './ai/AiContext';
import type { View } from './view';
import { isDesktop, keyLabel } from '../desktop/platform';
import { noteWebUrl } from './noteLink';

export interface SearchDialogActions {
  search(q: string): void;
  /** query: 친 검색어 (열린 노트에서 찾은 곳으로 간다) */
  openNote(guid: string, query?: string): void;
  newNote(title: string): void;
  setView(v: View): void;
  ask?(q: string): void;
  /** Ctrl+↵: 고른 노트를 새 창에서 (데스크톱 별도 노트 창). 없으면 브라우저 새 창으로 웹 주소 */
  openInWindow?(guid: string): void;
  /** 링크를 복사했다고 알리기 */
  notify?(msg: string): void;
}

const SCOPES: { label: string; icon: React.ReactNode; view: View }[] = [
  { label: '홈', icon: <Home size={14} />, view: { type: 'home' } },
  { label: '작업', icon: <CheckCircle2 size={14} />, view: { type: 'tasks' } },
  { label: '캘린더', icon: <CalendarDays size={14} />, view: { type: 'calendar' } },
  { label: '일기', icon: <NotebookPen size={14} />, view: { type: 'diary' } },
  { label: '노트북', icon: <BookOpen size={14} />, view: { type: 'notebooks' } },
  { label: '태그', icon: <Hash size={14} />, view: { type: 'tags' } },
  { label: '노트', icon: <FileText size={14} />, view: { type: 'all' } },
  { label: '나와 공유됨', icon: <Users size={14} />, view: { type: 'shared' } },
  { label: '템플릿', icon: <LayoutTemplate size={14} />, view: { type: 'templates' } },
  { label: '파일', icon: <Paperclip size={14} />, view: { type: 'files' } },
  { label: '휴지통', icon: <Trash2 size={14} />, view: { type: 'trash' } },
];

type Row = { key: string; icon: React.ReactNode; title: React.ReactNode; sub?: string; group?: string; /** 노트 줄이면 그 노트 (Ctrl+L·Ctrl+↵) */ note?: string; hint?: React.ReactNode; run(): void };

/** 최근 검색어 (Evernote 'Recent searches') — 이 기기에만, 5개 */
const RECENT_KEY = 'sn.search.recent';
const recentSearches = (): string[] => { try { return (JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as string[]).slice(0, 5); } catch { return []; } };
const rememberSearch = (q: string) => { try { localStorage.setItem(RECENT_KEY, JSON.stringify([q, ...recentSearches().filter((x) => x !== q)].slice(0, 5))); } catch { /* 저장 못 함 */ } };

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
  const smartRef = useRef<{ guid: string; title: string; notebookGuid: string; contentText: string }[]>([]);
  const data = useLiveQuery(async () => ({
    notes: await db.notes.filter((n) => n.active).toArray(),
    notebooks: await db.notebooks.toArray(),
    tags: await db.tags.toArray(),
    // 'contains:task'·'contains:calendarEvent' 검색이 노트 목록 검색과 같은 결과를 내게
    tasks: await db.tasks.toArray(),
    eventNotes: new Set((await db.events.toArray()).map((e) => e.noteGuid).filter(Boolean) as string[]),
  }), []);
  const ai = useAi();
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  useEffect(() => setIdx(0), [q]);

  const close = (f?: () => void) => { onClose(); f?.(); };
  const nbName = (g: string) => data?.notebooks.find((n) => n.guid === g)?.name ?? '';
  const term = q.trim();

  const rows = useMemo<Row[]>(() => {
    if (!data) return [];
    if (!term) {
      const week = Date.now() - 7 * 86_400_000;
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const out: Row[] = newTab ? [{ key: 'new', icon: <FileText size={15} />, title: '새 노트 만들기', hint: <CornerDownLeft size={14} />, run: () => close(() => actions.newNote('')) }] : [];
      if (!newTab) out.push(...recentSearches().map((r) => ({ key: `r:${r}`, icon: <Search size={15} />, title: r, group: '최근 검색', run: () => close(() => { rememberSearch(r); actions.search(r); }) })));
      for (const n of data.notes.filter((n) => n.updated >= week).sort((a, b) => b.updated - a.updated).slice(0, 8))
        out.push({ key: n.guid, note: n.guid, icon: <FileText size={15} />, title: noteTitle(n), sub: nbName(n.notebookGuid), group: n.updated >= today.getTime() ? '오늘' : '지난 7일', run: () => close(() => actions.openNote(n.guid)) });
      // Evernote처럼 최근에 쓴 노트북도 (지난 7일 칸 아래)
      for (const nb of data.notebooks.filter((b) => b.updated >= week).sort((a, b) => b.updated - a.updated).slice(0, 3))
        out.push({ key: `nb:${nb.guid}`, icon: <BookOpen size={15} />, title: nb.name, group: '지난 7일', run: () => close(() => actions.setView({ type: 'notebook', guid: nb.guid })) });
      // 같은 묶음끼리 붙여 둔다 (오늘 → 지난 7일)
      const order = ['최근 검색', '오늘', '지난 7일'];
      return out.map((r, i) => ({ r, i })).sort((a, b) => (a.r.group ? order.indexOf(a.r.group) : -1) - (b.r.group ? order.indexOf(b.r.group) : -1) || a.i - b.i).map((x) => x.r);
    }
    const out: Row[] = [];
    if (actions.ask) out.push({ key: 'ask', icon: <Sparkles size={15} className="text-primary" />, title: <>AI 비서에게 묻기 <b>“{term}”</b></>, run: () => close(() => actions.ask!(term)) });
    out.push({ key: 'new', icon: <Plus size={15} />, title: <>“{term}” 제목으로 새 노트 만들기</>, run: () => close(() => actions.newNote(term)) });
    const pq = parseQuery(term);
    const nbMap = new Map(data.notebooks.map((n) => [n.guid, n]));
    const tagMap = new Map(data.tags.map((t) => [t.guid, t]));
    const taskCount = taskCounts(data.tasks);
    const ctx = {
      now: Date.now(),
      notebookName: (g: string) => nbMap.get(g)?.name ?? '',
      notebookStack: (g: string) => nbMap.get(g)?.stack ?? null,
      tagName: (g: string) => tagMap.get(g)?.name ?? '',
      tasksOf: (g: string) => taskCount.get(g) ?? { open: 0, done: 0 },
      hasEvent: (g: string) => data.eventNotes.has(g),
      attachmentText: (h: string) => ai.texts.text(h),
    };
    const low = term.toLocaleLowerCase();
    const hits = data.notes.filter((n) => matchNote(pq, n, ctx))
      .sort((a, b) => Number((b.title || '').toLocaleLowerCase().includes(low)) - Number((a.title || '').toLocaleLowerCase().includes(low)) || b.updated - a.updated)
      .slice(0, 7);
    smartRef.current = hits.slice(0, 3);
    for (const t of data.tags.filter((x) => x.name.toLocaleLowerCase().includes(low)).slice(0, 3))
      out.push({ key: `tag:${t.guid}`, icon: <Hash size={15} />, title: t.name, group: '가장 맞는 것', run: () => close(() => actions.setView({ type: 'tag', guid: t.guid })) });
    for (const nb of data.notebooks.filter((n) => n.name.toLocaleLowerCase().includes(low)).slice(0, 3))
      out.push({ key: `nb:${nb.guid}`, icon: <BookOpen size={15} />, title: nb.name, group: '가장 맞는 것', run: () => close(() => actions.setView({ type: 'notebook', guid: nb.guid })) });
    for (const n of hits) out.push({ key: n.guid, note: n.guid, icon: <FileText size={15} />, title: noteTitle(n), sub: nbName(n.notebookGuid), group: '가장 맞는 것', run: () => close(() => actions.openNote(n.guid, term)) });
    return out;
  }, [data, term, actions, newTab, ai.texts, ai.version]);

  /** Ctrl+L: 고른 노트의 웹 주소 복사 */
  const copyLink = (guid: string) => {
    const url = noteWebUrl(guid);
    if (!url) return actions.notify?.('서버에 연결해야 노트 링크를 만들 수 있습니다.');
    navigator.clipboard.writeText(url).then(() => actions.notify?.('노트 링크를 복사했습니다.'), () => actions.notify?.('클립보드에 쓰지 못했습니다.'));
  };
  /** Ctrl+↵: 노트는 새 창에서, 다른 줄은 그냥 연다 */
  const openInWindow = (r: Row) => {
    if (!r.note) return r.run();
    if (actions.openInWindow) return close(() => actions.openInWindow!(r.note!));
    const url = noteWebUrl(r.note);
    if (url) close(() => window.open(url, '_blank', 'noopener'));
    else r.run();
  };
  const firstHit = rows.findIndex((r) => r.key !== 'ask' && r.key !== 'new');
  return createPortal(
    <div className={`fixed inset-0 z-[75] flex justify-center bg-black/40 px-4 ${isDesktop ? 'pt-[19vh]' : 'pt-[min(133px,13vh)]'}`} role="dialog" aria-label={newTab ? '새 탭에서 열기' : '검색'} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="flex h-[660px] max-h-[82vh] w-full max-w-[900px] flex-col overflow-hidden rounded-xl border border-line bg-editor shadow-modal">
        <form className="flex h-14 shrink-0 items-center gap-3 border-b border-line px-4" onSubmit={(e) => { e.preventDefault(); if (term) close(() => { rememberSearch(term); actions.search(term); }); }}>
          <Search size={20} className="text-ink-3" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={newTab ? '새 탭에서 열기…' : '검색하거나 질문하기…'} aria-label={newTab ? '새 탭에서 열기' : '검색어'}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Escape') { e.preventDefault(); onClose(); }
              else if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(rows.length - 1, i + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
              else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && rows[idx]) { e.preventDefault(); openInWindow(rows[idx]); }
              else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.code === 'KeyL' && rows[idx]?.note) { e.preventDefault(); copyLink(rows[idx].note!); }
              else if (e.key === 'Enter' && (idx > 0 || !term) && rows[idx]) { e.preventDefault(); rows[idx].run(); }
            }}
            className="min-w-0 flex-1 bg-transparent text-[18px] text-ink outline-none placeholder:text-ink-3" />
          {q && <button type="button" onClick={() => setQ('')} aria-label="검색어 지우기" className="rounded p-1 text-ink-2 hover:bg-surface"><X size={16} /></button>}
        </form>
        {!term && !newTab && (
          <div className="flex shrink-0 flex-wrap gap-1 bg-app px-3 py-0.5" aria-label="범위">
            {SCOPES.filter((s) => shared || s.view.type !== 'shared').map((s) => (
              <button key={s.label} type="button" onClick={() => close(() => actions.setView(s.view))} className="flex h-7 items-center gap-1 rounded px-2 text-[12px] font-medium text-ink-2 hover:bg-surface hover:text-ink [&_svg]:h-4 [&_svg]:w-4">{s.icon}{s.label}</button>
            ))}
          </div>
        )}
        <div className="flex min-h-0 flex-1">
          <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2" role="listbox" aria-label={term ? '검색 결과' : '최근 노트'}>
            {term && firstHit < 0 && <div className="px-2 pb-1 pt-3 text-[12px] font-semibold text-ink-2">맞는 노트가 없어요 · Enter로 본문까지 검색</div>}
            {rows.map((r, i) => (
              <div key={r.key}>
                {r.group && r.group !== rows[i - 1]?.group && <div className={`px-3 pb-1 text-[11px] font-medium text-ink-2 ${i === 0 ? 'pt-2' : 'pt-4'}`}>{r.group}</div>}
                <button role="option" aria-selected={i === idx} onMouseEnter={() => setIdx(i)} onClick={r.run}
                  className={`flex h-10 w-full items-center gap-2 rounded px-2 text-left ${i === idx ? 'bg-surface' : ''}`}>
                  <span className="shrink-0 text-ink-2 [&_svg]:h-4 [&_svg]:w-4">{r.icon}</span>
                  <span className="min-w-0 truncate text-[14px] text-ink-menu">{r.title}</span>
                  {r.sub && <span className="flex max-w-[45%] shrink-0 items-center gap-1 text-[13px] text-ink-3"><BookOpen size={13} className="shrink-0" /><span className="truncate">{r.sub}</span></span>}
                  {r.hint && <span className="ml-auto shrink-0 text-ink-2">{r.hint}</span>}
                </button>
              </div>
            ))}
            {!term && rows.length === 0 && <div className="px-3 py-6 text-[13px] text-ink-3">최근 7일 동안 고친 노트가 없어요.</div>}
          </div>
          {term && smartRef.current.length > 0 && (
            <aside className="w-[260px] shrink-0 max-md:hidden overflow-y-auto py-2 pr-3" aria-label="스마트 결과">
              <div className="flex items-center gap-1.5 px-1 pb-2 pt-1 text-[13px] font-semibold text-ink"><Sparkles size={14} className="text-ink-2" /> 스마트 결과</div>
              <div className="flex flex-col gap-1.5">
                {smartRef.current.map((n) => (
                  <button key={n.guid} onClick={() => close(() => actions.openNote(n.guid, term))} className="rounded-lg border border-line/70 bg-app px-2.5 py-2 text-left hover:border-line hover:bg-surface/60">
                    <div className="flex items-center gap-1 truncate text-[11px] text-ink-3"><BookOpen size={11} />{nbName(n.notebookGuid)}</div>
                    <div className="mt-0.5 truncate text-[13px] font-semibold text-ink">{noteTitle(n)}</div>
                    {n.contentText && <div className="sn-ko mt-0.5 line-clamp-2 text-[12px] leading-[17px] text-ink-2">{n.contentText.slice(0, 120)}</div>}
                  </button>
                ))}
              </div>
            </aside>
          )}
        </div>
        <div className="flex h-[41px] shrink-0 items-center gap-4 max-md:hidden border-t border-line px-4 text-[11px] text-ink-3">
          <span>↑↓ 선택</span><span>↵ 열기{newTab ? ' (새 탭)' : ''}</span><span>{keyLabel('⌘L', 'Ctrl+L')} 링크 복사</span><span>{keyLabel('⌘↵', 'Ctrl+↵')} 새 창에서 열기</span><span className="ml-auto">Esc 닫기</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
