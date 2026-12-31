/**
 * 노트 ⋯ (Evernote 'More actions'): 오른쪽 위에 붙는 340폭 창.
 * 맨 위 [동작 | 스타일] 탭, 동작 찾기 칸(입력하면 바로 거르고 Enter는 첫 항목), 묶음 제목이 있는 아이콘 목록,
 * 맨 아래 만든 날짜·수정·작성자. 스타일 탭은 노트 글꼴·크기와 앱 전체(넓은 노트·떠 있는 목차).
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight, Minus, MoreHorizontal, Plus, Search, Settings2, Trash2, Type, ALargeSmall, Palette } from 'lucide-react';
import { FONTS } from './formatKit';
import { saveSettings, useAppSettings } from './settingsStore';
import { DEFAULT_SETTINGS } from '../core/settings';

export interface NoteAction {
  label: string;
  icon: ReactNode;
  onSelect(): void;
  disabled?: boolean;
  danger?: boolean;
  /** 옆으로 열리는 하위 항목 */
  sub?: { label: string; onSelect(): void; disabled?: boolean }[];
  /** 찾기용 다른 이름 */
  keywords?: string;
}
export interface NoteActionGroup { title?: string; items: NoteAction[] }

export function NoteActionsButton({ groups, trash, info }: { groups: NoteActionGroup[]; trash?: () => void; info: [string, string][] }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={btn} onClick={() => setOpen((o) => !o)} aria-label="노트 더보기" title="노트 더보기" aria-expanded={open}
        className={`flex h-8 w-8 items-center justify-center rounded-md hover:bg-surface hover:text-ink ${open ? 'bg-surface text-ink' : 'text-ink-2'}`}>
        <MoreHorizontal size={18} />
      </button>
      {open && <Panel anchor={btn.current} groups={groups} trash={trash} info={info} onClose={() => setOpen(false)} />}
    </>
  );
}

function Panel({ anchor, groups, trash, info, onClose }: { anchor: HTMLElement | null; groups: NoteActionGroup[]; trash?: () => void; info: [string, string][]; onClose(): void }) {
  const [tab, setTab] = useState<'actions' | 'style'>('actions');
  const [q, setQ] = useState('');
  const [sub, setSub] = useState<string | null>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number }>({ top: -9999, left: -9999, maxHeight: 616 });
  useLayoutEffect(() => {
    if (!anchor) return;
    const r = anchor.getBoundingClientRect();
    const w = 340;
    setPos({ top: r.bottom + 6, left: Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)), maxHeight: Math.min(616, window.innerHeight - r.bottom - 16) });
  }, [anchor]);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node) && !anchor?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); if (sub) setSub(null); else onClose(); } };
    document.addEventListener('mousedown', down);
    window.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('mousedown', down); window.removeEventListener('keydown', key, true); };
  }, [anchor, onClose, sub]);

  const words = q.trim().toLowerCase();
  const match = (a: NoteAction) => !words || `${a.label} ${a.keywords ?? ''}`.toLowerCase().includes(words);
  const shown = groups.map((g) => ({ ...g, items: g.items.filter(match) })).filter((g) => g.items.length);
  const flat = shown.flatMap((g) => g.items).filter((a) => !a.disabled && !a.sub);
  // 찾기로도 보이되, 실수로 지우지 않게 Enter로는 고르지 않는다(flat에 넣지 않음)
  const showTrash = !!trash && (!words || '휴지통으로 이동 삭제 지우기 delete trash'.includes(words));
  const run = (f: () => void) => { onClose(); f(); };
  const row = 'flex h-[33px] w-full items-center gap-2.5 rounded-md px-2 text-left text-[14px] font-medium text-ink-menu hover:bg-surface disabled:opacity-40';

  return createPortal(
    <div ref={pop} role="dialog" aria-label="노트 더보기" className="fixed z-[90] flex w-[340px] flex-col rounded-xl border border-line/70 bg-editor p-2 shadow-pop" style={pos}>
      <div role="tablist" aria-label="노트 더보기 탭" className="mb-2 flex h-[34px] shrink-0 rounded-full bg-surface p-0.5">
        {([['actions', '동작'], ['style', '스타일']] as const).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`flex-1 rounded-full text-[13px] font-semibold ${tab === id ? 'bg-editor text-ink shadow-sm' : 'text-ink-2 hover:text-ink'}`}>{label}</button>
        ))}
      </div>
      {tab === 'actions' ? (
        <>
          <label className="mb-1 flex h-8 shrink-0 items-center gap-2 rounded-lg border border-transparent bg-app px-2.5 focus-within:border-accent">
            <Search size={15} className="text-ink-3" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="동작 찾기" aria-label="동작 찾기"
              onKeyDown={(e) => { if (e.key === 'Enter' && flat[0]) { e.preventDefault(); run(flat[0].onSelect); } }}
              className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3" />
          </label>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {shown.map((g, gi) => (
              <div key={gi} className="mt-1">
                {g.title && <div className="px-2 pb-0.5 pt-1.5 text-[11px] font-medium text-ink-3">{g.title}</div>}
                {g.items.map((a) => (
                  <div key={a.label}>
                    <button role="menuitem" disabled={a.disabled} onClick={() => (a.sub ? setSub(sub === a.label ? null : a.label) : run(a.onSelect))} aria-expanded={a.sub ? sub === a.label : undefined}
                      className={`${row} ${a.danger ? 'text-danger' : ''}`}>
                      <span className={`flex w-4 shrink-0 justify-center [&>svg]:h-4 [&>svg]:w-4 ${a.danger ? 'text-danger' : 'text-ink-2'}`}>{a.icon}</span>
                      <span className="min-w-0 flex-1 truncate">{a.label}</span>
                      {a.sub && <ChevronRight size={15} className={`text-ink-2 transition-transform ${sub === a.label ? 'rotate-90' : ''}`} />}
                    </button>
                    {a.sub && sub === a.label && (
                      <div className="mb-1 ml-8 border-l border-line/70 pl-1.5">
                        {a.sub.map((s) => <button key={s.label} role="menuitem" disabled={s.disabled} onClick={() => run(s.onSelect)} className={`${row} h-8 text-[13px]`}>{s.label}</button>)}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ))}
            {!shown.length && !showTrash && <p className="px-2 py-3 text-[13px] text-ink-3">맞는 동작이 없습니다</p>}
            {showTrash && (
              <>
                <div className="-mx-2 my-1.5 border-t border-line/70" />
                <button role="menuitem" onClick={() => run(trash!)} className={`${row} text-danger`}><Trash2 size={16} /> 휴지통으로 이동</button>
              </>
            )}
          </div>
          {!words && (
            <dl className="mt-1 shrink-0 border-t border-line/70 px-2 pb-1 pt-2 text-[12px]">
              {info.map(([k, v]) => <div key={k} className="flex gap-2 py-0.5"><dt className="text-ink-3">{k}</dt><dd className="ml-auto truncate text-ink-2">{v}</dd></div>)}
            </dl>
          )}
        </>
      ) : <StyleTab />}
    </div>,
    document.body,
  );
}

/** 스타일 탭 (Evernote Style): 글꼴 › · 글자 크기 › · 글자색 › 은 창 왼쪽에 [본문 | H1~H4] 단계별 띄움 창,
 *  앱 전체(접힘)는 넓은 노트·떠 있는 목차 */
const NOTE_COLORS: [string, string | null][] = [
  ['자동', null], ['연회색', '#d6d6d6'], ['회색', '#a3a3a3'], ['진회색', '#737373'], ['짙은 회색', '#404040'], ['검정', '#111111'], ['보라', '#8b5cf6'], ['분홍', '#d946ef'],
  ['빨강', '#ef4444'], ['주황', '#f97316'], ['노랑', '#facc15'], ['초록', '#4ade80'], ['청록', '#22d3ee'], ['하늘', '#0ea5e9'], ['파랑', '#3b82f6'],
];
type Level = 'p' | 'h1' | 'h2' | 'h3' | 'h4';
const LEVELS: [Level, string][] = [['p', '본문'], ['h1', 'H1'], ['h2', 'H2'], ['h3', 'H3'], ['h4', 'H4']];
const LEVEL_SIZE: Record<Level, number> = { p: 16, h1: 30, h2: 24, h3: 18, h4: 16 };

function StyleTab() {
  const s = useAppSettings();
  const n = s.notes ?? DEFAULT_SETTINGS.notes!;
  const [open, setOpen] = useState<'font' | 'size' | 'color' | null>(null);
  const [level, setLevel] = useState<Level>('p');
  const [app, setApp] = useState(false);
  const [top, setTop] = useState(0);
  const saveNotes = (f: (c: typeof n) => typeof n) => void saveSettings((c) => ({ ...c, notes: f(c.notes ?? DEFAULT_SETTINGS.notes!) }));
  const get = (lv: Level) => lv === 'p' ? { font: n.font, size: n.size, color: n.color ?? null } : { font: null, size: LEVEL_SIZE[lv], color: null, ...n.heads?.[lv] };
  const set = (lv: Level, p: { font?: string | null; size?: number; color?: string | null }) => saveNotes((c) => lv === 'p' ? { ...c, ...p } : { ...c, heads: { ...c.heads, [lv]: { ...c.heads?.[lv], ...p } } });
  const cur = get(level);
  const fontName = FONTS.find((f) => f.value === n.font)?.name ?? FONTS[0].name;
  const row = 'flex h-[33px] w-full items-center gap-2.5 rounded-md px-2 text-left text-[14px] font-medium text-ink-menu hover:bg-surface';
  const toggle = (on: boolean, label: string, f: (v: boolean) => void) => (
    <button role="switch" aria-checked={on} onClick={() => f(!on)} className={row}>
      <span className="flex-1 pl-[26px]">{label}</span>
      <span className={`relative h-5 w-[30px] rounded-full transition ${on ? 'bg-accent' : 'bg-ink-3/50'}`}><span className={`absolute top-[3px] h-[14px] w-[14px] rounded-full bg-white transition-all ${on ? 'left-[13px]' : 'left-[3px]'}`} /></span>
    </button>
  );
  const opener = (id: 'font' | 'size' | 'color', icon: ReactNode, label: string, value?: string) => (
    <button onClick={(e) => { setTop((e.currentTarget as HTMLElement).offsetTop); setOpen(open === id ? null : id); }} aria-expanded={open === id} className={`${row} ${open === id ? 'bg-surface' : ''}`}>
      <span className="flex w-4 justify-center text-ink-2">{icon}</span><span className="flex-1">{label}</span>
      {value && <span className="text-[13px] font-normal text-ink-2">{value}</span>}<ChevronRight size={15} className="text-ink-2" />
    </button>
  );
  return (
    <div className="relative min-h-0">
      <div className="px-2 pb-0.5 pt-1 text-[11px] font-medium text-ink-3">글자</div>
      {opener('font', <Type size={16} />, '글꼴', fontName)}
      {opener('size', <ALargeSmall size={16} />, '글자 크기')}
      {opener('color', <Palette size={16} />, '글자색')}
      {open && (
        <div role="group" aria-label={open === 'font' ? '단계별 글꼴' : open === 'size' ? '단계별 글자 크기' : '단계별 글자색'}
          className="absolute right-[calc(100%+14px)] w-[300px] rounded-xl border border-line/70 bg-editor p-2 shadow-pop" style={{ top: Math.max(0, top - 30) }}>
          <div role="tablist" aria-label="단계" className="mb-2 flex h-[30px] rounded-full bg-surface p-0.5">
            {LEVELS.map(([id, label]) => (
              <button key={id} role="tab" aria-selected={level === id} onClick={() => setLevel(id)}
                className={`rounded-full px-2.5 text-[12px] font-semibold ${id === 'p' ? 'flex-[1.6]' : 'flex-1'} ${level === id ? 'bg-editor text-ink shadow-sm' : 'text-ink-2 hover:text-ink'}`}>{label}</button>
            ))}
          </div>
          {open === 'font' && FONTS.map((f) => (
            <button key={f.name} role="menuitemradio" aria-checked={f.value === cur.font} onClick={() => set(level, { font: f.value })}
              className={`${row} ${f.value === cur.font ? 'text-accent' : ''}`} style={{ fontFamily: f.value ?? undefined }}>{f.name}</button>
          ))}
          {open === 'size' && (
            <div className="flex items-center px-1 py-1.5">
              <button onClick={() => set(level, { size: Math.max(10, cur.size - 1) })} aria-label="글자 작게" className="flex h-7 w-7 items-center justify-center rounded-full bg-surface text-ink-2 hover:text-ink"><Minus size={14} /></button>
              <span className="flex-1 text-center text-[14px] tabular-nums text-ink">{cur.size} <span className="text-[11px] text-ink-3">px</span></span>
              <button onClick={() => set(level, { size: Math.min(48, cur.size + 1) })} aria-label="글자 크게" className="flex h-7 w-7 items-center justify-center rounded-full bg-surface text-ink-2 hover:text-ink"><Plus size={14} /></button>
            </div>
          )}
          {open === 'color' && (
            <div className="grid grid-cols-8 gap-2 px-1 py-1" role="radiogroup" aria-label="글자색">
              {NOTE_COLORS.map(([name, v]) => (
                <button key={name} role="radio" aria-checked={cur.color === v} aria-label={name} title={name} onClick={() => set(level, { color: v })}
                  className={`h-6 w-6 rounded-full ${cur.color === v ? 'ring-2 ring-ink ring-offset-2 ring-offset-editor' : ''} ${v ? '' : 'sn-auto-color'}`} style={v ? { background: v } : undefined} />
              ))}
            </div>
          )}
        </div>
      )}
      <div className="-mx-2 my-1.5 border-t border-line/70" />
      <button onClick={() => setApp((v) => !v)} aria-expanded={app} className={row}>
        <Settings2 size={16} className="text-ink-2" /><span className="flex-1">앱 전체</span><ChevronDown size={15} className={`text-ink-2 ${app ? '' : '-rotate-90'}`} />
      </button>
      {app && (
        <>
          <p className="-mt-1 pb-1 pl-[34px] text-[12px] text-ink-3">이 노트만이 아니라 앱 전체에 적용됩니다</p>
          {toggle(!!s.editor.fullWidth, '넓은 노트', (v) => void saveSettings((c) => ({ ...c, editor: { ...c.editor, fullWidth: v } })))}
          {toggle(!!s.editor.floatToc, '떠 있는 목차', (v) => void saveSettings((c) => ({ ...c, editor: { ...c.editor, floatToc: v } })))}
        </>
      )}
    </div>
  );
}
