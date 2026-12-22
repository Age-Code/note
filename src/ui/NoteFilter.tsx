/**
 * 노트 목록 필터 단추·창·칩 줄, 노트 오른쪽 클릭 메뉴.
 */
import { noteTitle } from '../core/diary';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, ChevronRight, Clock3, Copy, CopyPlus, ExternalLink, FileDown, Filter, FolderInput, Info, LayoutTemplate, Link2, Paperclip, Pin, Printer, Star, Tag, Trash2, X } from 'lucide-react';
import { copyNoteLink } from './Editor';
import { setNoteIntent, type NoteIntent } from './noteIntent';
import { db } from '../db/db';
import { repo } from '../db/repo';
import { CONTAINS, DATE_PRESETS, EMPTY_FILTER, dateSelLabel, filterCount, filterToQuery, type ContainsKey, type DateSel, type NoteFilter } from '../core/noteFilter';
import { setListPrefs, useListPrefs } from './listPrefs';
import { useDialogs, useSafe } from './dialogs';
import type { Note } from '../core/types';
import { tagChipStyle } from './tagStyle';

const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

function useOrg() {
  return useLiveQuery(async () => ({ notebooks: await db.notebooks.orderBy('name').toArray(), tags: await db.tags.orderBy('name').toArray() }), []) ?? { notebooks: [], tags: [] };
}

// Evernote 필터 메뉴처럼: 한 줄씩(아이콘 · 이름 · ›), 누르면 오른쪽에 고르는 칸이 붙어 열린다
function Sec({ id, icon, label, on, openSec, setOpenSec, children }: { id: string; icon: ReactNode; label: string; on: boolean; openSec: string | null; setOpenSec(v: string | null): void; children: ReactNode }) {
  const row = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const open = openSec === id;
  useLayoutEffect(() => {
    if (!open || !row.current) return;
    const r = row.current.getBoundingClientRect();
    const box = row.current.closest('[role=dialog]')?.getBoundingClientRect() ?? r;
    const w = 268;
    const left = box.right + 6 + w > window.innerWidth - 8 ? box.left - 6 - w : box.right + 6;
    setAt({ left, top: Math.min(r.top - 8, window.innerHeight - 320) });
  }, [open]);
  return (
    <section>
      <button ref={row} onClick={() => setOpenSec(open ? null : id)} aria-expanded={open}
        className={`flex h-[33px] w-full items-center gap-2.5 rounded-md px-2 text-left text-[14px] font-medium hover:bg-surface ${open ? 'bg-surface' : ''} ${on ? 'text-accent' : 'text-ink'}`}>
        <span className="text-ink-2">{icon}</span>
        <span className="flex-1">{label}</span>
        {on && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
        <ChevronRight size={15} className="text-ink-2" />
      </button>
      {open && at && (
        <div role="group" aria-label={label} className="fixed z-[81] max-h-[320px] w-[268px] overflow-y-auto rounded-lg border border-line/70 bg-editor p-2.5 shadow-pop" style={at}>
          {children}
        </div>
      )}
    </section>
  );
}

/** 깔때기 단추 + 필터 창 */
export function NoteFilterButton() {
  const { filter } = useListPrefs();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const n = filterCount(filter);
  return (
    <>
      <button ref={btn} onClick={() => setOpen((o) => !o)} title="필터" aria-label={n ? `필터 ${n}개 켜짐` : '필터'} aria-expanded={open}
        className={`relative flex h-7 w-7 items-center justify-center rounded-md hover:bg-surface hover:text-ink ${n || open ? 'text-primary' : 'text-ink-2'}`}>
        <Filter size={15} />
        {n > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-0.5 text-[9px] font-bold text-on-primary">{n}</span>}
      </button>
      {open && <FilterPanel anchor={btn.current} onClose={() => setOpen(false)} />}
    </>
  );
}

function FilterPanel({ anchor, onClose }: { anchor: HTMLElement | null; onClose(): void }) {
  const [custom, setCustom] = useState<{ created: boolean; updated: boolean }>({ created: false, updated: false });
  const { filter } = useListPrefs();
  const org = useOrg();
  const set = (p: Partial<NoteFilter>) => setListPrefs({ filter: { ...filter, ...p } });
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: -9999, left: -9999 });
  const [tagQ, setTagQ] = useState('');
  const [openSec, setOpenSec] = useState<string | null>(null);
  useLayoutEffect(() => {
    const r = anchor?.getBoundingClientRect();
    if (!r) return;
    const w = 320;
    setPos({ top: Math.min(r.bottom + 6, window.innerHeight - 40), left: Math.min(Math.max(8, r.left - 10), window.innerWidth - w - 8) });
  }, [anchor]);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node) && !anchor?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [anchor, onClose]);
  const stacks = [...new Set(org.notebooks.map((n) => n.stack).filter(Boolean) as string[])].sort();
  const chip = (on: boolean) => `rounded-full border px-2.5 py-1 text-[12px] ${on ? 'border-primary bg-primary/10 text-primary' : 'border-line text-ink-2 hover:bg-surface hover:text-ink'}`;
  const toIn = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const fromIn = (v: string) => { const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
  const rangeOf = (v: DateSel | null): [string, string] | null => (v && typeof v === 'object' ? [toIn(v.from), toIn(v.to)] : null);
  const setRange = (key: 'created' | 'updated', a: string, b: string) => {
    if (!a || !b) return;
    let from = fromIn(a); let to = fromIn(b);
    if (to < from) [from, to] = [to, from];
    set({ [key]: { from, to } } as Partial<NoteFilter>);
  };
  const date = (key: 'created' | 'updated', label: string) => (
    <Sec openSec={openSec} setOpenSec={setOpenSec} id={key} icon={<Clock3 size={16} />} label={label} on={!!filter[key]}>
      <div className="flex flex-wrap gap-1.5">
        {DATE_PRESETS.map((d) => <button key={d.id} aria-pressed={filter[key] === d.id} onClick={() => set({ [key]: filter[key] === d.id ? null : d.id } as Partial<NoteFilter>)} className={chip(filter[key] === d.id)}>{d.label}</button>)}
        <button aria-pressed={typeof filter[key] === 'object' && filter[key] !== null} onClick={() => setCustom((c) => ({ ...c, [key]: !c[key] }))} className={chip(typeof filter[key] === 'object' && filter[key] !== null)}>직접 고르기</button>
      </div>
      {custom[key] && (
        <div className="mt-2 flex items-center gap-1.5 text-[12px] text-ink-2">
          <input type="date" aria-label={`${label} 시작`} value={rangeOf(filter[key])?.[0] ?? ''} onChange={(e) => setRange(key, e.target.value, rangeOf(filter[key])?.[1] ?? e.target.value)} className="h-7 min-w-0 flex-1 rounded border border-line bg-editor px-1.5 text-ink" />
          <span>~</span>
          <input type="date" aria-label={`${label} 끝`} value={rangeOf(filter[key])?.[1] ?? ''} onChange={(e) => setRange(key, rangeOf(filter[key])?.[0] ?? e.target.value, e.target.value)} className="h-7 min-w-0 flex-1 rounded border border-line bg-editor px-1.5 text-ink" />
        </div>
      )}
    </Sec>
  );
  const tags = org.tags.filter((t) => !tagQ || t.name.toLowerCase().includes(tagQ.toLowerCase()));
  return createPortal(
    <div ref={pop} role="dialog" aria-label="노트 필터" className="fixed z-[80] max-h-[70vh] w-[300px] overflow-y-auto rounded-lg border border-line/70 bg-editor p-2 shadow-pop" style={pos}>
      {filterCount(filter) > 0 && (
        <div className="flex items-center px-2 pb-1 pt-0.5">
          <span className="flex-1 text-[12px] font-medium text-ink-2">필터 {filterCount(filter)}개</span>
          <button onClick={() => setListPrefs({ filter: EMPTY_FILTER })} className="text-[12px] text-link hover:underline">모두 지우기</button>
        </div>
      )}
      <Sec openSec={openSec} setOpenSec={setOpenSec} id="tags" icon={<Tag size={16} />} label="태그" on={filter.tags.length > 0}>
        <input autoFocus value={tagQ} onChange={(e) => setTagQ(e.target.value)} placeholder="태그 찾기…" aria-label="태그 찾기" className="mb-2 h-8 w-full rounded-md border border-accent/70 bg-editor px-2 text-[13px] text-ink outline-none focus:border-accent" />
        <div className="flex max-h-[220px] flex-col overflow-y-auto">
          {tags.length ? tags.map((t) => (
            <label key={t.guid} className="flex h-8 cursor-pointer items-center gap-2.5 rounded-md px-1.5 hover:bg-surface">
              <input type="checkbox" checked={filter.tags.includes(t.guid)} onChange={() => set({ tags: toggle(filter.tags, t.guid) })} className="h-4 w-4 accent-accent" />
              <span className="inline-flex max-w-[190px] items-center gap-1 truncate rounded-md bg-surface px-1.5 py-0.5 text-[13px] font-medium text-ink" style={tagChipStyle(t)}><Tag size={12} /> {t.name}</span>
            </label>
          ))
            : <span className="text-[12px] text-ink-3">태그가 없습니다</span>}
        </div>
      </Sec>
      <Sec openSec={openSec} setOpenSec={setOpenSec} id="located" icon={<BookOpen size={16} />} label="위치" on={!!filter.located}>
        <select
          aria-label="노트북·스택"
          value={filter.located ? `${filter.located.kind}:${filter.located.id}` : ''}
          onChange={(e) => {
            const v = e.target.value;
            if (!v) return set({ located: null });
            const i = v.indexOf(':');
            set({ located: { kind: v.slice(0, i) as 'notebook' | 'stack', id: v.slice(i + 1) } });
          }}
          className="h-8 w-full rounded-md border border-line bg-editor px-2 text-[13px] text-ink outline-none focus:border-accent"
        >
          <option value="">모든 노트북</option>
          {stacks.length > 0 && <optgroup label="스택">{stacks.map((s) => <option key={s} value={`stack:${s}`}>{s}</option>)}</optgroup>}
          <optgroup label="노트북">{org.notebooks.map((n) => <option key={n.guid} value={`notebook:${n.guid}`}>{n.stack ? `${n.stack} › ` : ''}{n.name}</option>)}</optgroup>
        </select>
      </Sec>
      {date('created', '만든 날짜')}
      {date('updated', '수정한 날짜')}
      <Sec openSec={openSec} setOpenSec={setOpenSec} id="contains" icon={<Paperclip size={16} />} label="포함" on={filter.contains.length > 0}>
        <div className="flex flex-wrap gap-1.5">
          {CONTAINS.map((c) => <button key={c.id} aria-pressed={filter.contains.includes(c.id)} onClick={() => set({ contains: toggle(filter.contains, c.id) })} className={chip(filter.contains.includes(c.id))}>{c.label}</button>)}
        </div>
      </Sec>
    </div>,
    document.body,
  );
}

/** 목록 위에 켜진 필터를 칩으로 (눌러서 하나씩 빼기) */
export function NoteFilterBar() {
  const { filter } = useListPrefs();
  const org = useOrg();
  const { prompt, toast } = useDialogs();
  const safe = useSafe();
  if (!filterCount(filter)) return null;
  const set = (p: Partial<NoteFilter>) => setListPrefs({ filter: { ...filter, ...p } });
  const label = (d: DateSel) => dateSelLabel(d);
  const chips: { key: string; text: string; remove(): void }[] = [
    ...filter.tags.map((g) => ({ key: `t${g}`, text: `# ${org.tags.find((t) => t.guid === g)?.name ?? ''}`, remove: () => set({ tags: filter.tags.filter((x) => x !== g) }) })),
    ...(filter.located ? [{ key: 'loc', text: filter.located.kind === 'stack' ? `스택 ${filter.located.id}` : `노트북 ${org.notebooks.find((n) => n.guid === filter.located!.id)?.name ?? ''}`, remove: () => set({ located: null }) }] : []),
    ...(filter.created ? [{ key: 'cr', text: `만든 날짜 · ${label(filter.created)}`, remove: () => set({ created: null }) }] : []),
    ...(filter.updated ? [{ key: 'up', text: `수정 · ${label(filter.updated)}`, remove: () => set({ updated: null }) }] : []),
    ...filter.contains.map((c: ContainsKey) => ({ key: `c${c}`, text: CONTAINS.find((x) => x.id === c)!.label, remove: () => set({ contains: filter.contains.filter((x) => x !== c) }) })),
  ];
  const q = filterToQuery(filter, { tag: (g) => org.tags.find((t) => t.guid === g)?.name ?? '', notebook: (g) => org.notebooks.find((n) => n.guid === g)?.name ?? '' });
  return (
    <div className="mx-3 mb-2 flex flex-wrap items-center gap-1" aria-label="켜진 필터">
      {chips.map((c) => (
        <span key={c.key} className="flex items-center gap-0.5 rounded-full bg-primary/10 py-0.5 pl-2.5 pr-1 text-[12px] text-primary">
          {c.text}
          <button onClick={c.remove} aria-label={`${c.text} 필터 빼기`} className="rounded-full p-0.5 hover:bg-primary/15"><X size={11} /></button>
        </span>
      ))}
      <button onClick={() => setListPrefs({ filter: EMPTY_FILTER })} className="ml-1 text-[12px] text-ink-2 hover:text-ink">지우기</button>
      {q && (
        <button onClick={async () => { const n = await prompt({ title: '검색 저장', label: '이름', initial: chips.map((c) => c.text).join(', ') }); if (n && (await safe(() => repo.saveSearchToShortcuts(n, q)))) toast(`'${n}' 검색을 바로가기에 저장했습니다`); }}
          className="ml-auto text-[12px] text-link hover:underline">검색으로 저장</button>
      )}
    </div>
  );
}

/** 노트 카드 오른쪽 클릭 메뉴 */
export function NoteContextMenu({ note, x, y, onClose, onOpenInNewTab, onOpen, isShortcut }: { note: Note; x: number; y: number; onClose(): void; onOpenInNewTab?(g: string): void; /** 노트 열기 (편집기 동작 전에) */ onOpen?(g: string): void; isShortcut: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const safe = useSafe();
  const { toast } = useDialogs();
  const [pos, setPos] = useState({ top: y, left: x });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setPos({ top: Math.min(y, window.innerHeight - el.offsetHeight - 8), left: Math.min(x, window.innerWidth - el.offsetWidth - 8) });
    el.querySelector<HTMLButtonElement>('button')?.focus();
  }, [x, y]);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    window.addEventListener('blur', onClose);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); window.removeEventListener('blur', onClose); };
  }, [onClose]);
  const item = (icon: ReactNode, label: string, run: () => unknown, danger = false) => (
    <button role="menuitem" onClick={() => { onClose(); void run(); }}
      className={`flex h-9 w-full items-center gap-2.5 rounded-md px-2 text-left text-[14px] font-medium hover:bg-surface focus:bg-surface focus:outline-none [&_svg]:h-4 [&_svg]:w-4 ${danger ? 'text-danger' : 'text-ink'}`}>
      <span className={`flex w-4 justify-center ${danger ? '' : 'text-ink-2'}`} aria-hidden>{icon}</span>{label}
    </button>
  );
  const sep = <div className="-mx-2 my-1.5 border-t border-line/70" />;
  const pinned = note.attributes.pinned != null;
  // 편집기 쪽 동작(이동·태그·정보·인쇄…)은 노트를 연 뒤 편집기가 실행한다
  const viaEditor = (k: NoteIntent) => () => { onOpen?.(note.guid); setNoteIntent(note.guid, k); };
  return createPortal(
    <div ref={ref} role="menu" aria-label={`'${noteTitle(note)}' 메뉴`} className="fixed z-[80] max-h-[calc(100vh-16px)] w-[240px] overflow-y-auto rounded-lg border border-line/70 bg-editor p-2 shadow-pop" style={pos}>
      {onOpenInNewTab && <>{item(<ExternalLink />, '새 탭에서 열기', () => onOpenInNewTab(note.guid))}{sep}</>}
      {item(<FolderInput />, '이동…', viaEditor('move'))}
      {item(<Copy />, '다른 노트북에 복사…', viaEditor('copy'))}
      {item(<CopyPlus />, '복제', () => safe(() => repo.duplicateNote(note.guid)))}
      {sep}
      {item(<Tag />, '태그 고치기', viaEditor('tags'))}
      {sep}
      {item(<Star />, isShortcut ? '바로가기에서 빼기' : '바로가기에 추가', () => safe(() => repo.toggleShortcut({ kind: 'note', id: note.guid })))}
      {item(<Pin />, pinned ? '목록 고정 풀기' : '목록 맨 위에 고정', () => safe(() => repo.setNotePinned(note.guid, !pinned)))}
      {item(<LayoutTemplate />, '템플릿으로 저장', viaEditor('template'))}
      {item(<Link2 />, '노트 링크 복사', () => copyNoteLink(note.guid, note.title).then(() => toast('노트 링크를 복사했습니다. 다른 노트에 붙여 넣으세요.'), () => toast('클립보드에 쓰지 못했습니다.')))}
      {sep}
      {item(<Info />, '노트 정보', viaEditor('info'))}
      {sep}
      {item(<FileDown />, 'PDF로 내보내기', viaEditor('pdf'))}
      {item(<Printer />, '인쇄', viaEditor('print'))}
      {sep}
      {item(<Trash2 />, '휴지통으로 이동', async () => { await safe(() => repo.trashNote(note.guid)); toast(`'${noteTitle(note)}'을(를) 휴지통으로 옮겼습니다`, { label: '실행 취소', run: () => repo.restoreNote(note.guid) }); }, true)}
    </div>,
    document.body,
  );
}

export const PinMark = () => <Pin size={11} className="shrink-0 fill-current text-primary" aria-label="고정됨" />;
