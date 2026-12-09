/**
 * 노트 목록 필터 단추·창·칩 줄, 노트 오른쪽 클릭 메뉴.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Filter, Pin, X } from 'lucide-react';
import { db } from '../db/db';
import { repo } from '../db/repo';
import { CONTAINS, DATE_PRESETS, EMPTY_FILTER, dateSelLabel, filterCount, filterToQuery, type ContainsKey, type DateSel, type NoteFilter } from '../core/noteFilter';
import { setListPrefs, useListPrefs } from './listPrefs';
import { useDialogs, useSafe } from './dialogs';
import type { Note } from '../core/types';

const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

function useOrg() {
  return useLiveQuery(async () => ({ notebooks: await db.notebooks.orderBy('name').toArray(), tags: await db.tags.orderBy('name').toArray() }), []) ?? { notebooks: [], tags: [] };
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
  useLayoutEffect(() => {
    const r = anchor?.getBoundingClientRect();
    if (!r) return;
    const w = 320;
    setPos({ top: Math.min(r.bottom + 6, window.innerHeight - 40), left: Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8) });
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
    <section className="mb-3">
      <h3 className="mb-1.5 text-[12px] font-semibold text-ink-2">{label}</h3>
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
    </section>
  );
  const tags = org.tags.filter((t) => !tagQ || t.name.toLowerCase().includes(tagQ.toLowerCase()));
  return createPortal(
    <div ref={pop} role="dialog" aria-label="노트 필터" className="fixed z-[80] max-h-[70vh] w-[320px] overflow-y-auto rounded-xl bg-app p-4 shadow-pop ring-1 ring-line" style={pos}>
      <div className="mb-3 flex items-center">
        <h2 className="flex-1 text-[14px] font-semibold text-ink">필터 추가</h2>
        {filterCount(filter) > 0 && <button onClick={() => setListPrefs({ filter: EMPTY_FILTER })} className="text-[12px] text-link hover:underline">모두 지우기</button>}
      </div>
      <section className="mb-3">
        <h3 className="mb-1.5 text-[12px] font-semibold text-ink-2">태그</h3>
        {org.tags.length > 6 && <input value={tagQ} onChange={(e) => setTagQ(e.target.value)} placeholder="태그 찾기" aria-label="태그 찾기" className="mb-1.5 h-7 w-full rounded-md border border-line bg-editor px-2 text-[12px] text-ink outline-none focus:border-accent" />}
        <div className="flex max-h-[120px] flex-wrap gap-1.5 overflow-y-auto">
          {tags.length ? tags.map((t) => <button key={t.guid} aria-pressed={filter.tags.includes(t.guid)} onClick={() => set({ tags: toggle(filter.tags, t.guid) })} className={chip(filter.tags.includes(t.guid))}># {t.name}</button>)
            : <span className="text-[12px] text-ink-3">태그가 없습니다</span>}
        </div>
      </section>
      <section className="mb-3">
        <h3 className="mb-1.5 text-[12px] font-semibold text-ink-2">위치</h3>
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
      </section>
      {date('created', '만든 날짜')}
      {date('updated', '수정한 날짜')}
      <section>
        <h3 className="mb-1.5 text-[12px] font-semibold text-ink-2">포함</h3>
        <div className="flex flex-wrap gap-1.5">
          {CONTAINS.map((c) => <button key={c.id} aria-pressed={filter.contains.includes(c.id)} onClick={() => set({ contains: toggle(filter.contains, c.id) })} className={chip(filter.contains.includes(c.id))}>{c.label}</button>)}
        </div>
      </section>
    </div>,
    document.body,
  );
}

/** 목록 위에 켜진 필터를 칩으로 (눌러서 하나씩 빼기) */
export function NoteFilterBar() {
  const { filter } = useListPrefs();
  const org = useOrg();
  const { prompt } = useDialogs();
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
        <button onClick={async () => { const n = await prompt({ title: '검색 저장', label: '이름', initial: chips.map((c) => c.text).join(', ') }); if (n) await safe(() => repo.saveSearch(n, q)); }}
          className="ml-auto text-[12px] text-link hover:underline">검색으로 저장</button>
      )}
    </div>
  );
}

/** 노트 카드 오른쪽 클릭 메뉴 */
export function NoteContextMenu({ note, x, y, onClose, onOpenInNewTab, isShortcut }: { note: Note; x: number; y: number; onClose(): void; onOpenInNewTab?(g: string): void; isShortcut: boolean }) {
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
  const item = (label: string, run: () => unknown, danger = false) => (
    <button role="menuitem" onClick={() => { onClose(); void run(); }} className={`block w-full rounded-md px-3 py-1.5 text-left text-[13px] hover:bg-surface focus:bg-surface focus:outline-none ${danger ? 'text-danger' : 'text-ink-menu'}`}>{label}</button>
  );
  const pinned = note.attributes.pinned != null;
  return createPortal(
    <div ref={ref} role="menu" aria-label={`'${note.title || '제목 없음'}' 메뉴`} className="fixed z-[80] w-[200px] rounded-xl bg-app p-1.5 shadow-pop ring-1 ring-line" style={pos}>
      {item(pinned ? '고정 풀기' : '목록 맨 위에 고정', () => safe(() => repo.setNotePinned(note.guid, !pinned)))}
      {onOpenInNewTab && item('새 탭에서 열기', () => onOpenInNewTab(note.guid))}
      {item(isShortcut ? '바로가기에서 빼기' : '바로가기에 추가', () => safe(() => repo.toggleShortcut({ kind: 'note', id: note.guid })))}
      {item('복제', () => safe(() => repo.duplicateNote(note.guid)))}
      <div className="my-1 border-t border-line" />
      {item('휴지통으로 이동', async () => { await safe(() => repo.trashNote(note.guid)); toast(`'${note.title || '제목 없음'}'을(를) 휴지통으로 옮겼습니다`, { label: '실행 취소', run: () => repo.restoreNote(note.guid) }); }, true)}
    </div>,
    document.body,
  );
}

export const PinMark = () => <Pin size={11} className="shrink-0 fill-current text-primary" aria-label="고정됨" />;
