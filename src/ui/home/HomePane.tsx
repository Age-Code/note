/**
 * 홈 대시보드 (명세 ③ §4, 00 '홈 대시보드(위젯)'): 앱을 열면 처음 보이는 위젯 화면.
 * 위젯: 노트 · 스크래치 패드 · 오늘 노트 · 고정 노트 · 내 작업 · 캘린더 · 바로가기 · 태그 · 노트북 · 최근 첨부 · 필터한 노트.
 * '꾸미기'에서 추가·삭제·순서·너비를 바꾸고, 배치와 스크래치 패드는 여러 기기에서 같이 쓴다(공용 설정).
 */
import { noteTitle } from '../../core/diary';
import { tagChipStyle } from '../tagStyle';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Check, ChevronDown, CircleX, Eraser, FilePlus2, Pencil, BookOpen, CheckCircle2, ChevronRight, FileText, Hash, Image as ImageIcon, NotebookPen, Plus,
  Search,
} from 'lucide-react';
import { db } from '../../db/db';
import { repo } from '../../db/repo';
import type { CalEvent, Note, Shortcut, Task } from '../../core/types';
import {
  WIDGET_INFO, WIDGET_ORDER, addWidget, canAdd, moveWidgetTo, DEFAULT_LAYOUT, SIZE_SPAN, widgetSize, type WidgetSize, type CapturedKind, normalizeLayout, patchWidget, removeWidget, scratchToDoc, type HomeLayout, type Widget,
  HOME_BACKGROUNDS,
  homeBackground,
  setBackground,
} from '../../core/home';
import { PREF_GUIDS, dailySettings, dayStart, findDaily, builtinById } from '../../core/templates';
import { addDays, compareTasks, dateLabel, occurrences, startOfDay, timeLabel } from '../../core/tasks';
import { matchNote, parseQuery } from '../../core/search';
import { useDialogs, useSafe } from '../dialogs';
import { relTime, type View } from '../view';
import { TaskRow } from '../planner/TaskRow';
import { usePlanner } from '../planner/Planner';
import { taskCounts } from '../NoteList';
import { TemplatePicker } from '../templates/TemplatePicker';
import { Inspiration } from './Inspiration';
import { HomeMemories } from '../diary/Memories';
import { Menu } from '../Menu';
import { CLIPPER_ZIP_URL } from '../ClipperSection';

export interface HomeActions {
  openNote(guid: string): void;
  setView(v: View): void;
  newNote(): void;
  openDaily(): void;
  newFromTemplate(): void;
  /** 기본 템플릿으로 바로 새 노트 */
  useTemplate(id: string): void;
  /** 설정 › 연결된 앱 (웹 클리퍼 받기·설치 안내) */
  openClipperHelp?(): void;
}


export function HomePane({ actions }: { actions: HomeActions }) {
  const pref = useLiveQuery(() => db.prefs.get(PREF_GUIDS.home), []);
  const layout = useMemo(() => normalizeLayout(pref?.value), [pref]);
  // 꾸미기: 들어갈 때 배치를 기억해 두었다가 '취소'면 되돌린다
  const [editing, setEditing] = useState<HomeLayout | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  // 스크래치 패드 색도 꾸미기에서 바꾸므로, '취소'면 같이 되돌린다
  const scratchPref = useLiveQuery(() => db.prefs.get(PREF_GUIDS.scratch), []);
  const [scratchSnap, setScratchSnap] = useState<string | null>(null);
  const safe = useSafe();
  const save = (l: HomeLayout) => safe(() => repo.setPref('home', l));
  const bg = homeBackground(layout.background);
  const edit = !!editing;
  useEffect(() => {
    if (!edit) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') cancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps
  const cancel = () => {
    if (!editing) return;
    void save(editing);
    const cur = scratchPref?.value as { text?: string; color?: string } | undefined;
    if (scratchSnap && (cur?.color ?? 'yellow') !== scratchSnap) void safe(() => repo.setPref('scratch', { text: cur?.text ?? '', color: scratchSnap }));
    setEditing(null);
  };
  // 격자: Evernote처럼 378px 칸 최대 4개 (좁으면 줄어든다), 위젯은 1~3칸
  const gridRef = useRef<HTMLDivElement>(null);
  const cols = useGridCols(gridRef);
  const span = (w: Widget) => Math.min(SIZE_SPAN[widgetSize(w)], cols);
  // 꾸미는 중: 줄에 남는 빈 칸마다 '여기로 끌어 놓기' 자리를 둔다
  const cells: ({ w: Widget; i: number } | { hole: number; at: number })[] = [];
  {
    let rem = cols;
    layout.widgets.forEach((w, i) => {
      const n = span(w);
      if (edit && n > rem && rem < cols) { for (let k = 0; k < rem; k++) cells.push({ hole: cells.length, at: i }); rem = cols; }
      cells.push({ w, i });
      rem -= n; if (rem === 0) rem = cols;
    });
    if (edit) { const fill = rem === cols ? Math.min(cols, 1) : rem; for (let k = 0; k < fill; k++) cells.push({ hole: cells.length, at: layout.widgets.length }); }
  }
  const dropAt = (i: number) => { if (drag?.startsWith('new:')) void save(insertNew(layout, drag.slice(4) as Widget['type'], i)); else if (drag) void save(moveWidgetTo(layout, drag, i)); setDrag(null); };

  const body = (
    <div className="flex min-w-0 flex-1 overflow-hidden bg-panel">
    <div className="relative flex min-w-0 flex-1 flex-col overflow-y-auto">
      {bg && <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[180px]" style={{ background: bg.css }} />}
      <div className={`relative w-full pb-16 max-md:px-4 ${edit ? 'px-3 pt-2' : 'px-6 pt-6'}`}>
        {/* 꾸미는 중: Evernote '홈 사용자 지정' 띠 (취소 · 완료) */}
        {editing && (
          <div role="region" aria-label="홈 꾸미기" className="mb-6 flex h-16 items-center gap-2 rounded-xl border border-accent/70 bg-accent/15 px-3 text-[14px]">
            <span className="font-semibold text-ink">홈 꾸미기</span>
            <span className="min-w-0 flex-1 text-ink">위젯을 원하는 곳으로 끌어다 놓으세요.</span>
            <button onClick={cancel} className="h-9 rounded-lg px-3 font-semibold text-accent hover:bg-accent/10">취소</button>
            <button onClick={() => setEditing(null)} className="h-9 rounded-lg bg-accent px-3.5 font-semibold text-white">완료</button>
          </div>
        )}
        {/* Evernote 홈처럼: 왼쪽 '홈' 제목, 오른쪽 둥근 연필(꾸미기) */}
        <header className={`flex items-center gap-3 ${edit ? 'mb-12 px-4' : 'mb-11'} ${bg ? 'min-h-[120px] items-end' : ''}`}>
          <h1 className={`min-w-0 flex-1 text-[22px] font-semibold leading-7 ${bg ? 'text-white [text-shadow:0_1px_3px_rgba(0,0,0,.4)]' : 'text-ink'}`}>홈</h1>
          {!edit && <button onClick={() => { setEditing(layout); setScratchSnap(((scratchPref?.value as { color?: string } | undefined)?.color) ?? 'yellow'); }} title="홈 꾸미기" aria-label="홈 꾸미기" className="flex h-[38px] w-[38px] items-center justify-center rounded-full border border-line bg-panel text-ink hover:bg-surface"><Pencil size={17} /></button>}
        </header>

        {!edit && <HomeMemories onOpen={actions.openNote} />}
        {!edit && <Inspiration onUse={actions.useTemplate} />}

        {layout.widgets.length === 0 && !edit && (
          <div className="max-w-[1197px] rounded-xl border border-dashed border-line p-10 text-center text-[14px] text-ink-3">위젯이 없습니다. 오른쪽 위 연필 단추로 추가하세요.</div>
        )}

        <div ref={gridRef} className="grid gap-x-[31px] gap-y-12" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 378px))` }}>
          {cells.map((c) => 'w' in c ? (
            <Card
              key={c.w.id}
              widget={c.w}
              span={span(c.w)}
              actions={actions}
              editing={edit}
              dragging={drag === c.w.id}
              onDragStart={() => setDrag(c.w.id)}
              onDragEnd={() => setDrag(null)}
              onDropHere={() => dropAt(c.i)}
              onRemove={() => void save(removeWidget(layout, c.w.id))}
              onSize={(size) => void save(patchWidget(layout, c.w.id, { size, wide: undefined }))}
            >
              <WidgetBody widget={c.w} actions={actions} onPatch={(p) => void save(patchWidget(layout, c.w.id, p))} editing={edit} />
            </Card>
          ) : (
            <div key={`hole-${c.hole}`} onDragOver={(e) => e.preventDefault()} onDrop={() => dropAt(c.at)}
              className="mt-[42px] flex h-[257px] min-w-0 flex-col items-center justify-center gap-3 rounded-lg border border-line bg-panel px-2 text-center text-[15px] font-semibold text-ink">
              <DropArt />
              위젯을 여기로 끌어 놓으세요
            </div>
          ))}
        </div>
      </div>
    </div>
    {/* 꾸미는 중: 오른쪽 '배경 · 사용 가능한 위젯' 칸 */}
    {editing && <EditPanel layout={layout} bg={bg?.id ?? null} save={save} setDrag={setDrag} />}
    </div>
  );
  // 꾸미는 동안은 Evernote처럼 사이드바를 덮고 홈만 크게 보인다
  return edit ? <div className="fixed inset-0 z-30 flex bg-app p-2"><div className="flex min-w-0 flex-1 overflow-hidden rounded-lg">{body}</div></div> : body;
}

/** 꾸미기 오른쪽 칸: 배경 켜기·고르기, 사용 가능한 위젯(누르거나 끌어 놓아 추가) */
function EditPanel({ layout, bg, save, setDrag }: { layout: HomeLayout; bg: string | null; save(l: HomeLayout): unknown; setDrag(id: string | null): void }) {
  const [pick, setPick] = useState(false);
  return (
    <aside aria-label="사용 가능한 위젯" className="flex w-[212px] shrink-0 flex-col overflow-y-auto border-l border-line/70 bg-panel px-2.5 py-3">
      <div className="mb-3 flex items-center px-1">
        <span className="flex-1 text-[14px] font-semibold text-ink">배경</span>
        <button role="switch" aria-checked={!!bg} aria-label="배경" onClick={() => { if (bg) void save(setBackground(layout, null)); else { void save(setBackground(layout, HOME_BACKGROUNDS[0].id)); } }}
          className={`relative h-5 w-[30px] rounded-full transition ${bg ? 'bg-accent' : 'bg-ink-3/50'}`}>
          <span className={`absolute top-[3px] h-[14px] w-[14px] rounded-full bg-white transition-all ${bg ? 'left-[13px]' : 'left-[3px]'}`} />
        </button>
      </div>
      <button disabled={!bg} onClick={() => setPick((v) => !v)} aria-expanded={pick} className="mb-2 flex h-10 items-center justify-center gap-2 rounded-lg border border-line text-[14px] font-medium text-ink hover:bg-surface disabled:opacity-40">
        <ImageIcon size={16} /> 바꾸기
      </button>
      {pick && bg && (
        <div className="mb-3 grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="홈 배경">
          {HOME_BACKGROUNDS.map((b) => (
            <button key={b.id} role="radio" aria-checked={bg === b.id} title={b.label} aria-label={b.label} onClick={() => void save(setBackground(layout, b.id))}
              className={`h-9 rounded-md border border-line ${bg === b.id ? 'ring-2 ring-accent' : ''}`} style={{ background: b.css }} />
          ))}
        </div>
      )}
      <div className="mb-2 mt-4 flex items-center px-1">
        <span className="flex-1 text-[14px] font-semibold text-ink">사용 가능한 위젯</span>
        <button onClick={() => void save({ ...DEFAULT_LAYOUT, background: layout.background })} className="text-[12px] text-ink-2 hover:text-ink">처음대로</button>
      </div>
      <div className="flex flex-col gap-2">
        {WIDGET_ORDER.filter((t) => canAdd(layout, t)).map((t) => (
          <button key={t} draggable onDragStart={() => setDrag(`new:${t}`)} onDragEnd={() => setDrag(null)}
            onClick={() => void save(addWidget(layout, t))} title={WIDGET_INFO[t].description} aria-label={`${WIDGET_INFO[t].label} 위젯 추가`}
            className="group flex cursor-grab flex-col overflow-hidden rounded-lg border border-line/80 bg-editor text-left hover:border-accent">
            <WidgetPreview type={t} />
            <span className="border-t border-line/60 px-2.5 py-2 text-center text-[13px] font-medium text-ink">{WIDGET_INFO[t].label}</span>
          </button>
        ))}
        {WIDGET_ORDER.every((t) => !canAdd(layout, t)) && <p className="px-1 text-[12px] text-ink-3">모든 위젯을 쓰고 있습니다.</p>}
      </div>
    </aside>
  );
}

/** 목록에서 끌어 온 새 위젯을 i 자리에 넣는다 */
function insertNew(layout: HomeLayout, type: Widget['type'], i: number): HomeLayout {
  const added = addWidget(layout, type);
  if (added === layout) return layout;
  return moveWidgetTo(added, added.widgets[added.widgets.length - 1].id, i);
}

/** '위젯을 여기로' 그림: 네 칸 모양 (우리 색) */
function DropArt() {
  return (
    <svg width="72" height="72" viewBox="0 0 72 72" aria-hidden>
      <circle cx="36" cy="36" r="34" className="fill-surface" />
      <rect x="18" y="18" width="15" height="15" rx="4" className="fill-none stroke-ink" strokeWidth="2.2" />
      <rect x="39" y="18" width="15" height="15" rx="7.5" fill="#9bd36a" />
      <rect x="18" y="39" width="15" height="15" rx="4" fill="#2fa4b8" />
      <rect x="39" y="39" width="15" height="15" rx="4" className="fill-none stroke-ink" strokeWidth="2.2" />
    </svg>
  );
}

/** 위젯 목록의 미리보기 (선만으로 모양을 보여 준다) */
function WidgetPreview({ type }: { type: Widget['type'] }) {
  const bar = (w: string, key?: number) => <span key={key} className="block h-1 rounded-full bg-ink-3/50" style={{ width: w }} />;
  return (
    <span aria-hidden className="flex h-[150px] flex-col justify-center gap-2.5 px-3 py-3">
      {type === 'scratch' ? <span className="h-full rounded sn-scratch-yellow" />
        : type === 'notes' || type === 'pinned' || type === 'filtered' ? <span className="flex h-full gap-1.5">{[0, 1].map((i) => <span key={i} className="flex flex-1 flex-col gap-1.5 rounded border border-line/70 p-1.5">{bar('80%')}{bar('50%')}<span className="flex-1" />{bar('60%')}</span>)}</span>
        : type === 'tasks' ? [0, 1, 2, 3, 4].map((i) => <span key={i} className="flex items-center gap-2"><span className={`h-2.5 w-2.5 rounded-full border border-ink-3 ${i % 3 === 0 ? 'bg-ink-3' : ''}`} />{bar(`${80 - i * 10}%`)}</span>)
        : type === 'calendar' ? <span className="grid h-full grid-cols-7 gap-0.5">{Array.from({ length: 28 }, (_, i) => <span key={i} className={`rounded-sm ${i === 10 ? 'bg-accent/60' : 'bg-ink-3/20'}`} />)}</span>
        : [0, 1, 2, 3, 4].map((i) => bar(`${85 - i * 12}%`, i))}
    </span>
  );
}

/** 노트·스크래치 패드는 Evernote처럼 상자 없이, 나머지는 테두리 상자 안에 */
const BARE = new Set<Widget['type']>(['notes', 'scratch']);
/** 격자 칸 수: 칸 하나가 300px 아래로 줄지 않게 1~4칸 */
function useGridCols(ref: React.RefObject<HTMLDivElement | null>) {
  const [cols, setCols] = useState(4);
  useLayoutEffect(() => {
    const box = ref.current?.parentElement;
    if (!box) return;
    const fit = () => setCols(Math.max(1, Math.min(4, Math.floor((box.clientWidth + 31) / (300 + 31)))));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  });
  return cols;
}
const SIZE_LABEL: Record<WidgetSize, string> = { s: '작게', m: '보통', l: '크게' };

function Card({ widget, span, actions, editing, dragging, onDragStart, onDragEnd, onDropHere, onRemove, onSize, children }: {
  widget: Widget; span: number; actions: HomeActions; editing: boolean; dragging: boolean;
  onDragStart(): void; onDragEnd(): void; onDropHere(): void; onRemove(): void; onSize(s: WidgetSize): void; children: ReactNode;
}) {
  const title = widget.type === 'filtered' ? widget.name || WIDGET_INFO.filtered.label : WIDGET_INFO[widget.type].label;
  const bare = BARE.has(widget.type);
  const size = widgetSize(widget);
  const head = !editing ? <HeadTools widget={widget} actions={actions} /> : null;
  const go: Partial<Record<Widget['type'], View>> = { notes: { type: 'all' }, tasks: { type: 'tasks' }, calendar: { type: 'calendar' }, tags: { type: 'tags' }, notebooks: { type: 'notebooks' } };
  const target = go[widget.type];
  return (
    <section aria-label={title} draggable={editing} onDragStart={editing ? onDragStart : undefined} onDragEnd={onDragEnd}
      onDragOver={editing ? (e) => e.preventDefault() : undefined} onDrop={editing ? onDropHere : undefined}
      className={`group/w flex min-w-0 flex-col ${editing ? `cursor-grab ${dragging ? 'opacity-40' : ''}` : ''}`} style={{ gridColumn: `span ${span}` }}>
      <div className="mb-3 flex h-[30px] shrink-0 items-center gap-1 pl-0.5">
        {target && !editing
          ? <button onClick={() => actions.setView(target)} className="truncate text-[14px] font-semibold text-ink-2 hover:text-ink">{title}</button>
          : <h2 className="truncate text-[14px] font-semibold text-ink-2">{title}</h2>}
        {widget.type === 'captured' && <CapturedKindMenu widget={widget} editing={editing} />}
        <span className="flex-1" />
        {head}
        {editing && <IconBtn label="위젯 빼기" onClick={onRemove}><CircleX size={17} /></IconBtn>}
      </div>
      <div className={`relative h-[257px] min-h-0 ${bare ? '' : 'overflow-y-auto rounded-xl border border-surface bg-panel'}`}>
        <div className={`h-full ${editing && widget.type !== 'scratch' ? 'pointer-events-none select-none' : ''}`}>{children}</div>
        {editing && (
          <div className="absolute inset-x-0 bottom-2.5 flex h-[38px] items-center justify-center gap-2 bg-editor/95 text-[13px] text-ink-2" role="radiogroup" aria-label={`${title} 위젯 크기`}>
            위젯 크기
            {(['s', 'm', 'l'] as const).map((k) => (
              <button key={k} role="radio" aria-checked={size === k} aria-label={SIZE_LABEL[k]} title={SIZE_LABEL[k]} onClick={() => onSize(k)}
                className={`h-[26px] rounded-md border ${k === 's' ? 'w-[26px]' : k === 'm' ? 'w-[52px]' : 'w-[68px]'} ${size === k ? 'border-accent bg-surface ring-1 ring-accent' : 'border-line bg-surface'}`} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/** 위젯 머리 오른쪽: 마우스를 올리면 보이는 + 와 ⋯ (Evernote 노트·스크래치 패드 위젯) */
function HeadTools({ widget, actions }: { widget: Widget; actions: HomeActions }) {
  const cls = 'opacity-0 transition group-hover/w:opacity-100 focus-within:opacity-100';
  if (widget.type === 'notes') {
    return (
      <div className={`flex items-center gap-0.5 ${cls}`}>
        <IconBtn label="새 노트" onClick={actions.newNote}><FilePlus2 size={16} /></IconBtn>
        <NotesOrderMenu />
      </div>
    );
  }
  if (widget.type === 'scratch') return <div className={cls}><ScratchMenu actions={actions} /></div>;
  return null;
}

function IconBtn({ label, onClick, disabled, children }: { label: string; onClick(): void; disabled?: boolean; children: ReactNode }) {
  return (
    <button onClick={onClick} disabled={disabled} title={label} aria-label={label} className="flex h-7 w-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface hover:text-ink disabled:opacity-30">
      {children}
    </button>
  );
}

function WidgetBody({ widget, actions, onPatch, editing }: { widget: Widget; actions: HomeActions; onPatch(p: Partial<Widget>): void; editing?: boolean }) {
  switch (widget.type) {
    case 'notes': return <NotesWidget actions={actions} size={widgetSize(widget)} />;
    case 'scratch': return <ScratchWidget actions={actions} editing={editing} />;
    case 'daily': return <DailyWidget actions={actions} />;
    case 'pinned': return <PinnedWidget widget={widget} actions={actions} onPatch={onPatch} />;
    case 'tasks': return <TasksWidget actions={actions} />;
    case 'calendar': return <CalendarWidget actions={actions} />;
    case 'shortcuts': return <ShortcutsWidget actions={actions} />;
    case 'tags': return <TagsWidget actions={actions} />;
    case 'notebooks': return <NotebooksWidget actions={actions} />;
    case 'captured': return <CapturedWidget widget={widget} actions={actions} />;
    case 'filtered': return <FilteredWidget widget={widget} actions={actions} onPatch={onPatch} />;
  }
}

const useActiveNotes = () => useLiveQuery(() => db.notes.filter((n) => n.active).toArray(), []) ?? [];

function Empty({ children }: { children: ReactNode }) {
  return <div className="flex h-full items-center justify-center px-6 text-center text-[13px] text-ink-3">{children}</div>;
}

function NoteLine({ note, onOpen, meta }: { note: Note; onOpen(): void; meta?: ReactNode }) {
  return (
    <button onClick={onOpen} className="block w-full rounded-lg px-3 py-2 text-left hover:bg-surface/70">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-ink">{noteTitle(note)}</span>
        <span className="shrink-0 text-[12px] text-ink-3">{meta ?? relTime(note.updated)}</span>
      </div>
      {note.contentText && <div className="truncate text-[12px] text-ink-2">{note.contentText.slice(0, 160)}</div>}
    </button>
  );
}

// ── 노트: 세로 카드 한 줄 + '새 노트 만들기' 카드 (Evernote 홈) ──
/** 이 기기에 기억하는 작은 값 (노트 위젯 순서 등) — 같은 창의 다른 곳도 바로 따라 바뀐다 */
function useLocal<T extends string>(key: string, init: T): [T, (v: T) => void] {
  const read = () => (localStorage.getItem(key) as T | null) ?? init;
  const v = useSyncExternalStore((cb) => { window.addEventListener('sn-local', cb); return () => window.removeEventListener('sn-local', cb); }, read);
  return [v, (x: T) => { localStorage.setItem(key, x); window.dispatchEvent(new Event('sn-local')); }];
}
const useNotesOrder = () => useLocal<'updated' | 'created'>('sn.home.notesOrder', 'updated');

function NotesOrderMenu() {
  const [order, setOrder] = useNotesOrder();
  return (
    <Menu label="노트 위젯 더보기" items={[
      { label: '최근 고친 노트', onSelect: () => setOrder('updated'), hint: order === 'updated' ? <Check size={15} className="text-accent" /> : undefined },
      { label: '최근 만든 노트', onSelect: () => setOrder('created'), hint: order === 'created' ? <Check size={15} className="text-accent" /> : undefined },
    ]} />
  );
}

function NotesWidget({ actions, size }: { actions: HomeActions; size: WidgetSize }) {
  const [tab] = useNotesOrder();
  const notes = useActiveNotes();
  const books = useLiveQuery(() => db.notebooks.toArray(), []) ?? [];
  const tags = useLiveQuery(() => db.tags.toArray(), []) ?? [];
  const tasks = useLiveQuery(() => db.tasks.filter((t) => !!t.noteGuid).toArray(), []) ?? [];
  const counts = useMemo(() => taskCounts(tasks), [tasks]);
  const nbName = (g: string) => books.find((b) => b.guid === g)?.name ?? '';
  const list = [...notes].sort((a, b) => b[tab] - a[tab]).slice(0, size === 'l' ? 12 : size === 'm' ? 8 : 4);
  return (
    <div className="flex h-full gap-2 overflow-x-auto px-0.5 pb-1">
      {list.map((n) => {
        const c = counts.get(n.guid);
        const tg = n.tagGuids.map((g) => tags.find((t) => t.guid === g)).filter(Boolean).slice(0, 2);
        return (
          <button key={n.guid} onClick={() => actions.openNote(n.guid)}
            className="flex h-full w-[171px] shrink-0 flex-col rounded-lg bg-editor px-4 pb-4 pt-4 text-left shadow-[var(--home-card-shadow)] transition hover:shadow-[0_0_0_1px_var(--line)]">
            <span className="truncate text-[12px] text-ink-2">{nbName(n.notebookGuid)}</span>
            <span className="sn-ko mt-1 line-clamp-2 shrink-0 text-[13px] font-semibold leading-[18px] text-ink">{noteTitle(n)}</span>
            <FitLines className="mt-1.5 text-[13px] leading-5 text-ink-2" lineHeight={20}>{n.contentText?.slice(0, 240)}</FitLines>
            {(!!c && c.open + c.done > 0) || tg.length ? (
              <span className="mt-1.5 flex min-w-0 flex-wrap gap-1 overflow-hidden" style={{ maxHeight: 20 }}>
                {c && c.open + c.done > 0 && (
                  <span className="flex h-[18px] items-center gap-1 rounded-full bg-task/25 px-1.5 text-[11px] font-medium text-ink"><CheckCircle2 size={11} className="text-task" /> {c.done}/{c.open + c.done}</span>
                )}
                {tg.map((t) => <span key={t!.guid} className="flex h-[18px] max-w-[110px] items-center truncate rounded-full bg-surface px-1.5 text-[11px] font-medium text-ink" style={tagChipStyle(t!)}>{t!.name}</span>)}
              </span>
            ) : null}
            <span className="mt-3 text-[12px] text-ink-2">{relTime(n[tab])}</span>
          </button>
        );
      })}
      <button onClick={actions.newNote} className="flex h-full w-[136px] shrink-0 flex-col items-center justify-center gap-3 rounded-lg bg-editor text-[13px] font-semibold text-ink shadow-[var(--home-card-shadow)] hover:shadow-[0_0_0_1px_var(--line)]">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-on-primary"><FilePlus2 size={18} /></span>
        새 노트 만들기
      </button>
    </div>
  );
}

// ── 스크래치 패드: 바로 적는 메모, ⋯ 메뉴에서 노트로 바꾸기·지우기 ──
const SCRATCH_COLORS: [string, string][] = [['yellow', '노랑'], ['blue', '파랑'], ['red', '빨강'], ['green', '초록']];

function useScratch() {
  const pref = useLiveQuery(() => db.prefs.get(PREF_GUIDS.scratch), []);
  const text = ((pref?.value as { text?: string } | undefined)?.text ?? '') as string;
  const color = ((pref?.value as { color?: string } | undefined)?.color ?? 'yellow') as string;
  return { text, color };
}

function ScratchMenu({ actions }: { actions: HomeActions }) {
  const { text, color } = useScratch();
  const safe = useSafe();
  const { toast } = useDialogs();
  const toNote = async () => {
    if (!text.trim()) return;
    const [first, ...rest] = text.trim().split('\n');
    const n = await safe(() => repo.createNote(undefined, { title: first.slice(0, 120), content: scratchToDoc(rest.join('\n').trim() || '') }));
    if (!n) return;
    await safe(() => repo.setPref('scratch', { text: '', color }));
    window.dispatchEvent(new Event('sn-scratch-cleared'));
    toast('스크래치 패드를 노트로 만들었습니다.', { label: '열기', run: () => actions.openNote(n.guid) });
  };
  return (
    <Menu label="스크래치 패드 더보기" items={[
      { label: '노트로 만들기', icon: <FilePlus2 />, disabled: !text.trim(), onSelect: () => void toNote() },
      { label: '스크래치 패드 비우기', icon: <Eraser />, disabled: !text, onSelect: () => { void safe(() => repo.setPref('scratch', { text: '', color })); window.dispatchEvent(new Event('sn-scratch-cleared')); } },
    ]} />
  );
}

function ScratchWidget({ editing }: { actions: HomeActions; editing?: boolean }) {
  const { text: stored, color } = useScratch();
  const [text, setText] = useState(stored);
  const editingRef = useRef(false);
  const timer = useRef<number>(undefined);
  const safe = useSafe();
  // 다른 기기에서 고친 것: 여기서 쓰는 중이 아닐 때만 반영
  useEffect(() => { if (!editingRef.current) setText(stored); }, [stored]);
  useEffect(() => {
    const clear = () => { clearTimeout(timer.current); editingRef.current = false; setText(''); };
    window.addEventListener('sn-scratch-cleared', clear);
    return () => window.removeEventListener('sn-scratch-cleared', clear);
  }, []);
  const saveNow = (v: string) => { clearTimeout(timer.current); editingRef.current = false; return safe(() => repo.setPref('scratch', { text: v, color })); };
  const change = (v: string) => {
    setText(v);
    editingRef.current = true;
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void saveNow(v), 600);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <div className={`relative flex h-full flex-col rounded-lg sn-scratch-${color}`}>
      <textarea readOnly={editing}
        value={text}
        onChange={(e) => change(e.target.value)}
        onBlur={() => { if (editingRef.current) void saveNow(text); }}
        placeholder="적어 보세요…"
        aria-label="스크래치 패드 내용"
        className="min-h-0 flex-1 resize-none bg-transparent p-4 text-[14px] leading-6 text-ink outline-none placeholder:text-ink/45"
      />
      {editing && (
        <div role="radiogroup" aria-label="스크래치 패드 색" className="absolute inset-x-0 bottom-[48px] flex h-[38px] items-center justify-center gap-2 bg-editor/95 text-[13px] text-ink-2">
          색
          {SCRATCH_COLORS.map(([id, label]) => (
            <button key={id} role="radio" aria-checked={color === id} aria-label={label} title={label}
              onClick={() => void safe(() => repo.setPref('scratch', { text, color: id }))}
              className={`h-5 w-5 rounded-full sn-scratch-dot-${id} ${color === id ? 'ring-2 ring-accent ring-offset-2 ring-offset-editor' : ''}`} />
          ))}
        </div>
      )}
    </div>
  );
}

// ── 오늘 노트 (데일리 노트) ──
function DailyWidget({ actions }: { actions: HomeActions }) {
  const notes = useLiveQuery(() => db.notes.filter((n) => n.active && n.attributes.source === 'daily.note').toArray(), []) ?? [];
  const [settings, setSettings] = useState(false);
  const today = findDaily(notes, dayStart(Date.now()));
  const recent = notes.filter((n) => n !== today).sort((a, b) => (b.attributes.subjectDate ?? 0) - (a.attributes.subjectDate ?? 0)).slice(0, 5);
  return (
    <div className="flex h-full flex-col p-3">
      {today ? (
        <button onClick={() => actions.openNote(today.guid)} className="rounded-lg bg-editor p-3 text-left hover:ring-1 hover:ring-accent">
          <div className="text-[12px] font-medium text-accent">오늘</div>
          <div className="truncate text-[15px] font-semibold text-ink">{noteTitle(today)}</div>
          <div className="mt-0.5 line-clamp-2 text-[12px] text-ink-2">{today.contentText || '아직 비어 있습니다'}</div>
          {!!today.todoTotal && <div className="mt-1.5 text-[12px] text-ink-3">할 일 {today.todoDone}/{today.todoTotal}</div>}
        </button>
      ) : (
        <div className="rounded-lg border border-dashed border-line p-4 text-center">
          <p className="mb-2 text-[13px] text-ink-2">오늘 노트가 아직 없습니다</p>
          <button onClick={actions.openDaily} className="h-8 rounded-full bg-primary px-3.5 text-[13px] font-semibold text-on-primary">오늘 노트 만들기</button>
        </div>
      )}
      <div className="mt-3 flex-1 overflow-y-auto">
        {recent.map((n) => (
          <button key={n.guid} onClick={() => actions.openNote(n.guid)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-surface/70">
            <span className="w-24 shrink-0 text-[12px] text-ink-3">{n.attributes.subjectDate ? dateLabel(n.attributes.subjectDate) : ''}</span>
            <span className="truncate text-[13px] text-ink">{noteTitle(n)}</span>
          </button>
        ))}
      </div>
      <button onClick={() => setSettings(true)} className="mt-1 self-start text-[12px] text-link hover:underline">데일리 노트 설정</button>
      {settings && <DailySettingsDialog onClose={() => setSettings(false)} />}
    </div>
  );
}

/** 데일리 노트 설정 (명세 ③ §9 Daily note: 자동 생성 · 템플릿 · 노트북) */
export function DailySettingsDialog({ onClose }: { onClose(): void }) {
  const [picking, setPicking] = useState(false);
  return (
    <div className="sn-backdrop fixed inset-0 z-40 flex items-center justify-center" onMouseDown={onClose}>
      <div role="dialog" aria-label="데일리 노트 설정" className="w-[440px] rounded-2xl border border-line bg-app p-6 shadow-modal" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && !picking && onClose()}>
        <h2 className="mb-1 text-[18px] font-semibold text-ink">데일리 노트 설정</h2>
        <DailySettingsBody picking={picking} setPicking={setPicking} />
        <div className="mt-5 flex justify-end"><button onClick={onClose} className="h-9 rounded-full bg-primary px-4 text-[14px] font-semibold text-on-primary">완료</button></div>
      </div>
    </div>
  );
}

/** 데일리 노트 설정 내용 (설정 창 › 환경설정 › 템플릿에서도 쓴다) */
export function DailySettingsBody({ picking, setPicking }: { picking: boolean; setPicking(v: boolean): void }) {
  const pref = useLiveQuery(() => db.prefs.get(PREF_GUIDS.daily), []);
  const notebooks = useLiveQuery(() => db.notebooks.orderBy('name').toArray(), []) ?? [];
  const mine = useLiveQuery(() => db.templates.toArray(), []) ?? [];
  const cfg = dailySettings(pref);
  const safe = useSafe();
  const set = (p: Partial<typeof cfg>) => safe(() => repo.setPref('daily', { ...cfg, ...p }));
  const tplName = cfg.templateId === 'blank' ? '빈 노트' : (builtinById(cfg.templateId)?.name ?? mine.find((t) => t.guid === cfg.templateId)?.name ?? '데일리 노트 (기본)');
  return (
    <>
      <p className="mb-4 text-[13px] text-ink-2">날마다 노트 하나를 정한 템플릿으로 만듭니다. 사이드바 + 메뉴나 홈에서 '오늘 노트'로 엽니다.</p>
      <label className="mb-3 block">
        <span className="mb-1 block text-[12px] font-medium text-ink-2">노트북</span>
        <select value={cfg.notebookGuid ?? ''} onChange={(e) => void set({ notebookGuid: e.target.value || null })} aria-label="데일리 노트 노트북" className="h-9 w-full rounded-lg border border-line bg-panel px-2 text-[14px] text-ink">
          <option value="">기본 노트북</option>
          {notebooks.map((n) => <option key={n.guid} value={n.guid}>{n.stack ? `${n.stack} › ` : ''}{n.name}</option>)}
        </select>
      </label>
      <div className="mb-3">
        <span className="mb-1 block text-[12px] font-medium text-ink-2">템플릿</span>
        <button onClick={() => setPicking(true)} className="flex h-9 w-full items-center justify-between rounded-lg border border-line bg-panel px-3 text-[14px] text-ink hover:bg-surface">
          {tplName} <ChevronRight size={15} className="text-ink-3" />
        </button>
      </div>
      <label className="flex items-start gap-2.5 text-[14px] text-ink">
        <input type="checkbox" checked={cfg.autoCreate} onChange={(e) => void set({ autoCreate: e.target.checked })} className="mt-1 accent-accent" />
        <span>앱을 열면 오늘 노트를 자동으로 만들기<span className="block text-[12px] text-ink-3">로그인했으면 첫 동기화가 끝난 뒤에 만들어, 다른 기기에서 만든 오늘 노트와 겹치지 않게 합니다.</span></span>
      </label>
      {picking && (
        <div onMouseDown={(e) => e.stopPropagation()}>
          <TemplatePicker heading="데일리 노트 템플릿" actionText="이 템플릿으로" blank current={cfg.templateId} onClose={() => setPicking(false)} onPick={(id) => { void set({ templateId: id }); setPicking(false); }} />
        </div>
      )}
    </>
  );
}

// ── 고정 노트 ──
function PinnedWidget({ widget, actions, onPatch }: { widget: Widget; actions: HomeActions; onPatch(p: Partial<Widget>): void }) {
  const notes = useActiveNotes();
  const note = notes.find((n) => n.guid === widget.noteGuid);
  const [choosing, setChoosing] = useState(false);
  const [q, setQ] = useState('');
  if (!note || choosing) {
    const found = notes.filter((n) => !q.trim() || (n.title || '').toLocaleLowerCase().includes(q.trim().toLocaleLowerCase())).sort((a, b) => b.updated - a.updated).slice(0, 20);
    return (
      <div className="flex h-full flex-col p-3">
        <p className="mb-2 text-[13px] text-ink-2">{note ? '바꿀 노트를 고르세요' : '늘 보이게 둘 노트를 고르세요'}</p>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="노트 제목으로 찾기" aria-label="고정할 노트 찾기" className="mb-2 h-8 rounded-lg bg-editor px-3 text-[13px] text-ink outline-none focus:ring-1 focus:ring-accent" />
        <div className="flex-1 overflow-y-auto">
          {found.map((n) => (
            <button key={n.guid} onClick={() => { onPatch({ noteGuid: n.guid }); setChoosing(false); setQ(''); }} className="block w-full truncate rounded-md px-2 py-1.5 text-left text-[13px] text-ink hover:bg-surface/70">{noteTitle(n)}</button>
          ))}
        </div>
        {note && <button onClick={() => setChoosing(false)} className="mt-1 self-end text-[12px] text-ink-2 hover:underline">취소</button>}
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col">
      <button onClick={() => actions.openNote(note.guid)} className="min-h-0 flex-1 overflow-hidden px-4 pt-3 text-left">
        <div className="mb-1 truncate text-[16px] font-semibold text-ink">{noteTitle(note)}</div>
        <div className="whitespace-pre-wrap text-[13px] leading-6 text-ink-2">{note.contentText.slice(0, 900) || '내용 없음'}</div>
      </button>
      <div className="flex shrink-0 items-center justify-between border-t border-line px-3 py-1.5 text-[12px]">
        <span className="text-ink-3">{relTime(note.updated)} 수정</span>
        <button onClick={() => setChoosing(true)} className="text-link hover:underline">다른 노트 고정</button>
      </div>
    </div>
  );
}

// ── 내 작업 ──
function TasksWidget({ actions }: { actions: HomeActions }) {
  const planner = usePlanner();
  const data = useLiveQuery(async () => ({ tasks: await db.tasks.filter((t) => !t.completed).toArray(), notes: await db.notes.toArray() }), []);
  if (!data) return null;
  const noteMap = new Map(data.notes.map((n) => [n.guid, n]));
  const list = data.tasks.filter((t) => !t.noteGuid || noteMap.get(t.noteGuid)?.active !== false).sort(compareTasks);
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center px-3 pt-2">
        <span className="flex-1 text-[12px] text-ink-3">남은 작업 {list.length}개</span>
        <button onClick={() => planner?.newTask()} className="flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium text-link hover:bg-surface"><Plus size={13} /> 새 작업</button>
        <button onClick={() => actions.setView({ type: 'tasks' })} className="h-7 rounded-full px-2.5 text-[12px] text-ink-2 hover:bg-surface">모두 보기</button>
      </div>
      {list.length === 0 ? <Empty>남은 작업이 없습니다</Empty> : (
        <div className="flex-1 overflow-y-auto px-1.5 py-1">
          {list.slice(0, 12).map((t) => <TaskRow key={t.guid} task={t} compact noteTitle={t.noteGuid ? noteMap.get(t.noteGuid)?.title ?? '' : undefined} />)}
        </div>
      )}
    </div>
  );
}

// ── 캘린더: 오늘부터 7일 일정과 마감 ──
function CalendarWidget({ actions }: { actions: HomeActions }) {
  const planner = usePlanner();
  const data = useLiveQuery(async () => ({ events: await db.events.toArray(), tasks: await db.tasks.filter((t) => !t.completed && t.due != null).toArray() }), []);
  if (!data) return null;
  const from = startOfDay(Date.now());
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  const rows = days.map((d) => {
    const end = addDays(d, 1);
    const evs = data.events.flatMap((e: CalEvent) => occurrences(e, d, end)).sort((a, b) => Number(b.event.allDay) - Number(a.event.allDay) || a.start - b.start);
    const due = data.tasks.filter((t: Task) => t.due! >= d && t.due! < end);
    return { d, evs, due };
  }).filter((r, i) => i === 0 || r.evs.length || r.due.length);
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center px-3 pt-2">
        <span className="flex-1 text-[12px] text-ink-3">오늘부터 7일</span>
        <button onClick={() => planner?.newEvent()} className="flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium text-link hover:bg-surface"><Plus size={13} /> 새 일정</button>
        <button onClick={() => actions.setView({ type: 'calendar' })} className="h-7 rounded-full px-2.5 text-[12px] text-ink-2 hover:bg-surface">캘린더 열기</button>
      </div>
      <div className="flex-1 overflow-y-auto px-3 py-1">
        {rows.map(({ d, evs, due }) => (
          <div key={d} className="mb-2">
            <div className={`text-[12px] font-semibold ${d === from ? 'text-accent' : 'text-ink-2'}`}>{dateLabel(d)}</div>
            {!evs.length && !due.length && <div className="py-1 text-[12px] text-ink-3">일정 없음</div>}
            {evs.map((o) => (
              <button key={`${o.event.guid}-${o.start}`} onClick={() => planner?.openEvent(o.event.guid)} className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-surface/70">
                <span className="h-2 w-2 shrink-0 rounded-full bg-event" />
                <span className="w-16 shrink-0 text-[12px] text-ink-3">{o.event.allDay ? '종일' : timeLabel(o.start)}</span>
                <span className="truncate text-[13px] text-ink">{o.event.title || '제목 없는 일정'}</span>
              </button>
            ))}
            {due.map((t) => (
              <button key={t.guid} onClick={() => planner?.openTask(t.guid)} className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-surface/70">
                <span className="h-2 w-2 shrink-0 rounded-sm bg-task" />
                <span className="w-16 shrink-0 text-[12px] text-ink-3">{t.dueAllDay ? '마감' : timeLabel(t.due!)}</span>
                <span className="truncate text-[13px] text-ink">{t.title || '제목 없는 작업'}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── 바로가기 ──
function ShortcutsWidget({ actions }: { actions: HomeActions }) {
  const data = useLiveQuery(async () => ({
    shortcuts: await repo.getShortcuts(), notebooks: await db.notebooks.toArray(), tags: await db.tags.toArray(), searches: await db.searches.toArray(), notes: await db.notes.toArray(),
  }), []);
  if (!data) return null;
  const items = data.shortcuts.map((s: Shortcut) => {
    if (s.kind === 'notebook') { const x = data.notebooks.find((n) => n.guid === s.id); return x && { key: s.id, label: x.name, icon: <BookOpen size={14} />, go: () => actions.setView({ type: 'notebook', guid: x.guid }) }; }
    if (s.kind === 'tag') { const x = data.tags.find((n) => n.guid === s.id); return x && { key: s.id, label: x.name, icon: <Hash size={14} />, go: () => actions.setView({ type: 'tag', guid: x.guid }) }; }
    if (s.kind === 'search') { const x = data.searches.find((n) => n.guid === s.id); return x && { key: s.id, label: x.name, icon: <Search size={14} />, go: () => actions.setView({ type: 'search', query: x.query, savedGuid: x.guid }) }; }
    if (s.kind === 'note') { const x = data.notes.find((n) => n.guid === s.id && n.active); return x && { key: s.id, label: noteTitle(x), icon: <FileText size={14} />, go: () => actions.openNote(x.guid) }; }
    return null;
  }).filter(Boolean) as { key: string; label: string; icon: ReactNode; go(): void }[];
  if (!items.length) return <Empty>노트·노트북·태그 메뉴의 '바로가기에 추가'로 여기에 모읍니다</Empty>;
  return (
    <div className="p-1.5">
      {items.map((i) => (
        <button key={i.key} onClick={i.go} className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[14px] text-ink hover:bg-surface/70"><span className="text-ink-2">{i.icon}</span><span className="truncate">{i.label}</span></button>
      ))}
    </div>
  );
}

// ── 태그 ──
function TagsWidget({ actions }: { actions: HomeActions }) {
  const tags = useLiveQuery(() => db.tags.orderBy('name').toArray(), []) ?? [];
  const notes = useActiveNotes();
  const count = new Map<string, number>();
  for (const n of notes) for (const g of n.tagGuids) count.set(g, (count.get(g) ?? 0) + 1);
  if (!tags.length) return <Empty>태그가 없습니다</Empty>;
  return (
    <div className="flex flex-wrap content-start gap-1.5 p-3">
      {tags.map((t) => (
        <button key={t.guid} onClick={() => actions.setView({ type: 'tag', guid: t.guid })} className="flex h-7 items-center gap-1.5 rounded-full bg-surface px-3 text-[13px] text-ink hover:ring-1 hover:ring-accent" style={tagChipStyle(t)}>
          {t.name}<span className="text-[11px] text-ink-3">{count.get(t.guid) ?? 0}</span>
        </button>
      ))}
    </div>
  );
}

// ── 노트북: 최근에 쓴 순 ──
function NotebooksWidget({ actions }: { actions: HomeActions }) {
  const notebooks = useLiveQuery(() => db.notebooks.toArray(), []) ?? [];
  const notes = useActiveNotes();
  const last = new Map<string, number>();
  const count = new Map<string, number>();
  for (const n of notes) { last.set(n.notebookGuid, Math.max(last.get(n.notebookGuid) ?? 0, n.updated)); count.set(n.notebookGuid, (count.get(n.notebookGuid) ?? 0) + 1); }
  const list = [...notebooks].sort((a, b) => (last.get(b.guid) ?? 0) - (last.get(a.guid) ?? 0));
  return (
    <div className="p-1.5">
      {list.map((nb) => (
        <button key={nb.guid} onClick={() => actions.setView({ type: 'notebook', guid: nb.guid })} className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left hover:bg-surface/70">
          <NotebookPen size={15} className="shrink-0 text-ink-2" />
          <span className="min-w-0 flex-1 truncate text-[14px] text-ink">{nb.stack ? <span className="text-ink-3">{nb.stack} › </span> : null}{nb.name}</span>
          <span className="shrink-0 text-[12px] text-ink-3">{count.get(nb.guid) ?? 0}개 · {last.has(nb.guid) ? relTime(last.get(nb.guid)!) : '비어 있음'}</span>
        </button>
      ))}
    </div>
  );
}

// ── 최근 첨부 (이미지·파일이 든 노트) ──
const CAPTURE_KINDS: [CapturedKind, string][] = [['web', '웹 클립'], ['image', '이미지'], ['doc', '문서'], ['audio', '오디오'], ['mail', '메일']];
const isCaptured = (n: Note, k: CapturedKind) =>
  k === 'web' ? n.attributes.source === 'web.clip' || !!n.attributes.sourceURL
  : k === 'mail' ? (n.attributes.source ?? '').startsWith('mail')
  : (n.resources ?? []).some((r) => (k === 'image' ? r.mime.startsWith('image/') : k === 'audio' ? r.mime.startsWith('audio/') : !r.mime.startsWith('image/') && !r.mime.startsWith('audio/')));
const CAPTURE_EMPTY: Record<CapturedKind, string> = {
  web: '웹에서 찾은 쓸모 있는 정보를 저장하세요.', image: '노트에 넣은 이미지가 여기에 모입니다.', doc: 'PDF 같은 문서를 넣은 노트가 여기에 모입니다.',
  audio: '음성 메모와 녹음이 여기에 모입니다.', mail: '메일로 넣은 노트가 여기에 모입니다.',
};

/** 위젯 제목 옆 '웹 클립 ⌄' */
function CapturedKindMenu({ widget, editing }: { widget: Widget; editing: boolean }) {
  const pref = useLiveQuery(() => db.prefs.get(PREF_GUIDS.home), []);
  const safe = useSafe();
  const kind = widget.kind ?? 'web';
  const set = (k: CapturedKind) => { const l = normalizeLayout(pref?.value); void safe(() => repo.setPref('home', patchWidget(l, widget.id, { kind: k }))); };
  return (
    <div className={`ml-2 [&>div>button]:h-7 [&>div>button]:w-auto [&>div>button]:gap-1 [&>div>button]:px-1.5 [&>div>button]:text-[13px] [&>div>button]:font-medium [&>div>button]:text-ink-2 ${editing ? 'pointer-events-none' : ''}`}>
      <Menu label="최근 캡처 종류" align="left" trigger={<>{CAPTURE_KINDS.find((x) => x[0] === kind)![1]}<ChevronDown size={14} /></>}
        items={CAPTURE_KINDS.map(([k, label]) => ({ label, onSelect: () => set(k), hint: k === kind ? <Check size={15} className="text-accent" /> : undefined }))} />
    </div>
  );
}

function CapturedWidget({ widget, actions }: { widget: Widget; actions: HomeActions }) {
  const notes = useActiveNotes();
  const kind = widget.kind ?? 'web';
  const items = notes.filter((n) => isCaptured(n, kind)).sort((a, b) => b.created - a.created).slice(0, 12);
  if (!items.length) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <CaptureArt />
        <p className="text-[14px] font-semibold text-ink">{CAPTURE_EMPTY[kind]}</p>
        {kind === 'web' && (actions.openClipperHelp
          ? <button onClick={actions.openClipperHelp} className="h-8 rounded-lg border border-line px-3 text-[13px] font-semibold leading-8 text-ink hover:bg-surface">웹 클리퍼 받기</button>
          : <a href={CLIPPER_ZIP_URL} target="_blank" rel="noreferrer" className="h-8 rounded-lg border border-line px-3 text-[13px] font-semibold leading-8 text-ink hover:bg-surface">웹 클리퍼 받기</a>)}
      </div>
    );
  }
  return (
    <div className="flex h-full gap-2 overflow-x-auto p-3">
      {items.map((n) => (
        <button key={n.guid} onClick={() => actions.openNote(n.guid)} className="flex h-full w-[171px] shrink-0 flex-col rounded-lg bg-editor p-3.5 text-left hover:ring-1 hover:ring-line">
          <span className="truncate text-[12px] text-ink-2">{n.attributes.sourceURL ? safeHost(n.attributes.sourceURL) : relTime(n.created)}</span>
          <span className="sn-ko mt-1 line-clamp-2 shrink-0 text-[13px] font-semibold leading-[18px] text-ink">{noteTitle(n)}</span>
          <FitLines className="mt-1.5 text-[13px] leading-5 text-ink-2" lineHeight={20}>{n.contentText?.slice(0, 200)}</FitLines>
        </button>
      ))}
    </div>
  );
}
/**
 * 남은 높이에 들어가는 만큼만 줄을 보여 주고 마지막 줄 끝은 '…'.
 * 고정 line-clamp는 카드가 낮으면 아래 줄이 반쯤 잘려 보였다.
 */
function FitLines({ children, className = '', lineHeight }: { children: ReactNode; className?: string; lineHeight: number }) {
  const box = useRef<HTMLSpanElement>(null);
  const [lines, setLines] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setLines(Math.max(0, Math.floor((el.clientHeight + 1) / lineHeight)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [lineHeight]);
  return (
    <span ref={box} className={`block min-h-0 flex-1 overflow-hidden ${className}`}>
      <span className="sn-ko" style={{ display: lines ? '-webkit-box' : 'none', WebkitBoxOrient: 'vertical', WebkitLineClamp: lines, overflow: 'hidden' }}>{children}</span>
    </span>
  );
}
const safeHost = (u: string) => { try { return new URL(u).hostname; } catch { return u; } };

/** 빈 최근 캡처 그림: 지구본과 메모 두 장 (우리 색) */
function CaptureArt() {
  return (
    <svg width="84" height="84" viewBox="0 0 84 84" aria-hidden>
      <circle cx="42" cy="42" r="40" className="fill-surface" />
      <rect x="14" y="20" width="22" height="18" rx="4" fill="#b996e8" transform="rotate(-12 25 29)" />
      <circle cx="42" cy="44" r="17" className="fill-none stroke-ink" strokeWidth="2.4" />
      <path d="M25 44h34M42 27c-6 5-6 29 0 34M42 27c6 5 6 29 0 34" className="fill-none stroke-ink" strokeWidth="2" />
      <rect x="50" y="48" width="22" height="18" rx="4" fill="#8cc152" transform="rotate(10 61 57)" />
    </svg>
  );
}

// ── 필터한 노트 (검색 조건) ──
function FilteredWidget({ widget, actions, onPatch }: { widget: Widget; actions: HomeActions; onPatch(p: Partial<Widget>): void }) {
  const { prompt } = useDialogs();
  const data = useLiveQuery(async () => ({
    notes: await db.notes.filter((n) => n.active).toArray(), notebooks: await db.notebooks.toArray(), tags: await db.tags.toArray(), tasks: await db.tasks.toArray(),
    eventNotes: new Set((await db.events.toArray()).map((e) => e.noteGuid).filter(Boolean) as string[]),
  }), []);
  const list = useMemo(() => {
    if (!data || !widget.query?.trim()) return [];
    const nb = new Map(data.notebooks.map((n) => [n.guid, n]));
    const tg = new Map(data.tags.map((t) => [t.guid, t]));
    const tc = taskCounts(data.tasks);
    const q = parseQuery(widget.query);
    const ctx = { now: Date.now(), notebookName: (g: string) => nb.get(g)?.name ?? '', notebookStack: (g: string) => nb.get(g)?.stack ?? null, tagName: (g: string) => tg.get(g)?.name ?? '', tasksOf: (g: string) => tc.get(g) ?? { open: 0, done: 0 }, hasEvent: (g: string) => data.eventNotes.has(g) };
    return data.notes.filter((n) => matchNote(q, n, ctx)).sort((a, b) => b.updated - a.updated);
  }, [data, widget.query]);
  const edit = async () => {
    const query = await prompt({ title: '필터 조건', label: '검색어 (예: tag:업무 todo:false, notebook:여행)', initial: widget.query ?? '' });
    if (query == null) return;
    const name = await prompt({ title: '위젯 이름', initial: widget.name || query });
    onPatch({ query: query.trim(), name: (name ?? '').trim() || query.trim() });
  };
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 px-3 pt-2">
        <code className="min-w-0 flex-1 truncate text-[12px] text-ink-3">{widget.query || '조건 없음'}</code>
        <button onClick={edit} className="h-7 shrink-0 rounded-full px-2.5 text-[12px] font-medium text-link hover:bg-surface">조건 바꾸기</button>
        {widget.query && <button onClick={() => actions.setView({ type: 'search', query: widget.query! })} className="h-7 shrink-0 rounded-full px-2.5 text-[12px] text-ink-2 hover:bg-surface">모두 보기</button>}
      </div>
      {list.length === 0 ? <Empty>{widget.query ? '맞는 노트가 없습니다' : "'조건 바꾸기'로 검색 조건을 정하세요"}</Empty> : (
        <div className="flex-1 overflow-y-auto p-1.5">{list.slice(0, 12).map((n) => <NoteLine key={n.guid} note={n} onOpen={() => actions.openNote(n.guid)} />)}</div>
      )}
    </div>
  );
}
