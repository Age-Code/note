/**
 * 홈 대시보드 (명세 ③ §4, 00 '홈 대시보드(위젯)'): 앱을 열면 처음 보이는 위젯 화면.
 * 위젯: 노트 · 스크래치 패드 · 오늘 노트 · 고정 노트 · 내 작업 · 캘린더 · 바로가기 · 태그 · 노트북 · 최근 첨부 · 필터한 노트.
 * '꾸미기'에서 추가·삭제·순서·너비를 바꾸고, 배치와 스크래치 패드는 여러 기기에서 같이 쓴다(공용 설정).
 */
import { tagChipStyle } from '../tagStyle';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowDown, ArrowUp, CircleX, FilePlus2, LayoutGrid, Pencil, BookOpen, CheckCircle2, ChevronRight, FileText, Hash, Image as ImageIcon, NotebookPen, Paperclip, Plus,
  Search,
} from 'lucide-react';
import { db } from '../../db/db';
import { repo } from '../../db/repo';
import type { CalEvent, Note, Shortcut, Task } from '../../core/types';
import {
  WIDGET_INFO, WIDGET_ORDER, addWidget, canAdd, moveWidget, moveWidgetTo, DEFAULT_LAYOUT, normalizeLayout, patchWidget, removeWidget, scratchToDoc, type HomeLayout, type Widget,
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

export interface HomeActions {
  openNote(guid: string): void;
  setView(v: View): void;
  newNote(): void;
  openDaily(): void;
  newFromTemplate(): void;
  /** 기본 템플릿으로 바로 새 노트 */
  useTemplate(id: string): void;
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

  return (
    <div className="flex min-w-0 flex-1 overflow-hidden bg-panel">
    <div className="relative flex min-w-0 flex-1 flex-col overflow-y-auto">
      {bg && <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[180px]" style={{ background: bg.css }} />}
      <div className="relative w-full px-6 pb-16 pt-6 max-md:px-4">
        {/* 꾸미는 중: Evernote '홈 사용자 지정' 막대 (취소 · 완료) */}
        {editing && (
          <div role="region" aria-label="홈 꾸미기" className="mb-6 flex items-center gap-3 rounded-lg border border-accent/60 bg-accent/15 px-4 py-3 text-[14px]">
            <span className="font-semibold text-ink">홈 꾸미기</span>
            <span className="min-w-0 flex-1 text-ink-2">위젯을 원하는 곳으로 끌어다 놓고, 크기를 고르세요.</span>
            <button onClick={() => {
              void save(editing);
              const cur = scratchPref?.value as { text?: string; color?: string } | undefined;
              if (scratchSnap && (cur?.color ?? 'yellow') !== scratchSnap) void safe(() => repo.setPref('scratch', { text: cur?.text ?? '', color: scratchSnap }));
              setEditing(null);
            }} className="h-8 rounded-md px-3 font-medium text-accent hover:bg-accent/10">취소</button>
            <button onClick={() => setEditing(null)} className="h-8 rounded-md bg-accent px-3.5 font-semibold text-white">완료</button>
          </div>
        )}
        {/* Evernote 홈처럼: 왼쪽 '홈' 제목, 오른쪽 둥근 연필(꾸미기) */}
        <header className={`mb-8 flex items-center gap-3 ${bg ? 'min-h-[120px] items-end' : ''}`}>
          <h1 className={`min-w-0 flex-1 text-[22px] font-bold leading-[30px] ${bg ? 'text-white [text-shadow:0_1px_3px_rgba(0,0,0,.4)]' : 'text-ink'}`}>홈</h1>
          {!edit && <button onClick={() => { setEditing(layout); setScratchSnap(((scratchPref?.value as { color?: string } | undefined)?.color) ?? 'yellow'); }} title="홈 꾸미기" aria-label="홈 꾸미기" className="flex h-10 w-10 items-center justify-center rounded-full border border-line/80 bg-panel text-ink hover:bg-surface"><Pencil size={17} /></button>}
        </header>

        {!edit && <Inspiration onUse={actions.useTemplate} />}

        {layout.widgets.length === 0 && !edit && (
          <div className="rounded-xl border border-dashed border-line p-10 text-center text-[14px] text-ink-3">위젯이 없습니다. 오른쪽 위 연필 단추로 추가하세요.</div>
        )}

        <div className="grid max-w-[1640px] grid-cols-1 gap-x-6 gap-y-10 md:grid-cols-[repeat(auto-fill,minmax(340px,1fr))]">
          {layout.widgets.map((w, i) => (
            <Card
              key={w.id}
              widget={w}
              editing={edit}
              first={i === 0}
              last={i === layout.widgets.length - 1}
              dragging={drag === w.id}
              onDragStart={() => setDrag(w.id)}
              onDragEnd={() => setDrag(null)}
              onDropHere={() => { if (drag && drag !== w.id) void save(moveWidgetTo(layout, drag, i)); setDrag(null); }}
              onMove={(d) => void save(moveWidget(layout, w.id, d))}
              onRemove={() => void save(removeWidget(layout, w.id))}
              onWide={(wide) => void save(patchWidget(layout, w.id, { wide }))}
            >
              <WidgetBody widget={w} actions={actions} onPatch={(p) => void save(patchWidget(layout, w.id, p))} editing={edit} />
            </Card>
          ))}
          {edit && (
            <div onDragOver={(e) => e.preventDefault()} onDrop={() => { if (drag) void save(moveWidgetTo(layout, drag, layout.widgets.length)); setDrag(null); }}
              className="flex h-[295px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-line text-center text-[14px] font-medium text-ink-2">
              <LayoutGrid size={28} className="text-ink-3" />
              여기로 위젯을 끌어다 놓거나<br />오른쪽 목록에서 고르세요
            </div>
          )}
        </div>
      </div>
    </div>
    {/* 꾸미는 중: 오른쪽 '배경 · 사용 가능한 위젯' 칸 */}
    {editing && (
      <aside aria-label="사용 가능한 위젯" className="flex w-[200px] shrink-0 flex-col overflow-y-auto border-l border-line/70 bg-panel px-3 py-4">
        <div className="mb-2 text-[14px] font-semibold text-ink">배경</div>
        <div className="mb-5 grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="홈 배경">
          <button role="radio" aria-checked={!bg} onClick={() => void save(setBackground(layout, null))} className={`h-9 rounded-md border text-[11px] text-ink-2 ${!bg ? 'border-accent ring-1 ring-accent' : 'border-line'}`}>없음</button>
          {HOME_BACKGROUNDS.map((b) => (
            <button key={b.id} role="radio" aria-checked={bg?.id === b.id} title={b.label} aria-label={b.label} onClick={() => void save(setBackground(layout, b.id))}
              className={`h-9 rounded-md border border-line ${bg?.id === b.id ? 'ring-1 ring-accent' : ''}`} style={{ background: b.css }} />
          ))}
        </div>
        <div className="mb-2 flex items-center">
          <span className="flex-1 text-[14px] font-semibold text-ink">사용 가능한 위젯</span>
          <button onClick={() => void save({ ...DEFAULT_LAYOUT, background: layout.background })} className="text-[12px] text-ink-2 hover:text-ink">처음대로</button>
        </div>
        <div className="flex flex-col gap-2">
          {WIDGET_ORDER.filter((t) => canAdd(layout, t)).map((t) => (
            <button key={t} onClick={() => void save(addWidget(layout, t))} title={WIDGET_INFO[t].description} aria-label={`${WIDGET_INFO[t].label} 위젯 추가`}
              className="group flex flex-col overflow-hidden rounded-lg border border-line/80 bg-editor text-left hover:border-accent">
              <WidgetPreview type={t} />
              <span className="border-t border-line/60 px-2.5 py-1.5 text-center text-[13px] font-medium text-ink">{WIDGET_INFO[t].label}</span>
            </button>
          ))}
          {WIDGET_ORDER.every((t) => !canAdd(layout, t)) && <p className="text-[12px] text-ink-3">모든 위젯을 쓰고 있습니다.</p>}
        </div>
      </aside>
    )}
    </div>
  );
}

/** 위젯 목록의 작은 미리보기 (선만으로 모양을 보여 준다) */
function WidgetPreview({ type }: { type: Widget['type'] }) {
  const bar = (w: string, key?: number) => <span key={key} className="block h-1 rounded-full bg-ink-3/50" style={{ width: w }} />;
  return (
    <span aria-hidden className="flex h-[64px] flex-col justify-center gap-1.5 px-3">
      {type === 'scratch' ? <span className="h-full rounded bg-scratch" />
        : type === 'notes' ? <span className="flex h-full gap-1">{[0, 1, 2].map((i) => <span key={i} className="flex-1 rounded border border-line/70 p-1">{bar('70%')}</span>)}</span>
        : type === 'tasks' ? [0, 1, 2].map((i) => <span key={i} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full border border-ink-3" />{bar(`${70 - i * 15}%`)}</span>)
        : type === 'calendar' ? <span className="grid h-full grid-cols-7 gap-0.5">{Array.from({ length: 14 }, (_, i) => <span key={i} className="rounded-sm bg-ink-3/25" />)}</span>
        : [0, 1, 2].map((i) => bar(`${85 - i * 20}%`, i))}
    </span>
  );
}

/** 노트·스크래치 패드는 Evernote처럼 상자 없이, 나머지는 테두리 상자 안에 */
const BARE = new Set<Widget['type']>(['notes', 'scratch']);

function Card({ widget, editing, first, last, dragging, onDragStart, onDragEnd, onDropHere, onMove, onRemove, onWide, children }: {
  widget: Widget; editing: boolean; first: boolean; last: boolean; dragging: boolean;
  onDragStart(): void; onDragEnd(): void; onDropHere(): void; onMove(d: number): void; onRemove(): void; onWide(wide: boolean): void; children: ReactNode;
}) {
  const title = widget.type === 'filtered' ? widget.name || WIDGET_INFO.filtered.label : WIDGET_INFO[widget.type].label;
  const bare = BARE.has(widget.type);
  return (
    <section aria-label={title} draggable={editing} onDragStart={editing ? onDragStart : undefined} onDragEnd={onDragEnd}
      onDragOver={editing ? (e) => e.preventDefault() : undefined} onDrop={editing ? onDropHere : undefined}
      className={`flex min-w-0 flex-col ${editing ? `cursor-grab rounded-lg ${dragging ? 'opacity-40' : ''}` : ''} ${widget.wide ? 'md:col-span-2' : ''}`}>
      <div className="mb-3 flex h-7 shrink-0 items-center gap-2">
        <h2 className="flex-1 truncate text-[15px] font-semibold text-ink">{title}</h2>
        {editing && (
          <div className="flex items-center gap-0.5">
            <IconBtn label="앞으로" disabled={first} onClick={() => onMove(-1)}><ArrowUp size={14} /></IconBtn>
            <IconBtn label="뒤로" disabled={last} onClick={() => onMove(1)}><ArrowDown size={14} /></IconBtn>
            <IconBtn label="위젯 빼기" onClick={onRemove}><CircleX size={16} /></IconBtn>
          </div>
        )}
      </div>
      <div className={`relative h-[256px] min-h-0 ${bare ? '' : 'overflow-y-auto rounded-lg border border-line/80 bg-panel'} ${editing && widget.type !== 'scratch' ? 'pointer-events-none select-none' : ''}`}>{children}</div>
      {editing && (
        <div className="mt-2 flex items-center justify-center gap-2 rounded-md bg-editor py-1.5 text-[13px] text-ink-2" role="radiogroup" aria-label={`${title} 위젯 크기`}>
          위젯 크기
          <button role="radio" aria-checked={!widget.wide} aria-label="보통" title="보통" onClick={() => onWide(false)} className={`h-6 w-8 rounded border ${!widget.wide ? 'border-accent bg-accent/20' : 'border-line bg-surface'}`} />
          <button role="radio" aria-checked={!!widget.wide} aria-label="넓게" title="넓게" onClick={() => onWide(true)} className={`h-6 w-14 rounded border ${widget.wide ? 'border-accent bg-accent/20' : 'border-line bg-surface'}`} />
        </div>
      )}
    </section>
  );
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
    case 'notes': return <NotesWidget actions={actions} wide={!!widget.wide} editing={editing} />;
    case 'scratch': return <ScratchWidget actions={actions} editing={editing} />;
    case 'daily': return <DailyWidget actions={actions} />;
    case 'pinned': return <PinnedWidget widget={widget} actions={actions} onPatch={onPatch} />;
    case 'tasks': return <TasksWidget actions={actions} />;
    case 'calendar': return <CalendarWidget actions={actions} />;
    case 'shortcuts': return <ShortcutsWidget actions={actions} />;
    case 'tags': return <TagsWidget actions={actions} />;
    case 'notebooks': return <NotebooksWidget actions={actions} />;
    case 'captured': return <CapturedWidget actions={actions} />;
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
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-ink">{note.title || '제목 없음'}</span>
        <span className="shrink-0 text-[12px] text-ink-3">{meta ?? relTime(note.updated)}</span>
      </div>
      {note.contentText && <div className="truncate text-[12px] text-ink-2">{note.contentText.slice(0, 160)}</div>}
    </button>
  );
}

// ── 노트: 세로 카드 한 줄 + '새 노트 만들기' 카드 (Evernote 홈) ──
function NotesWidget({ actions, wide, editing }: { actions: HomeActions; wide: boolean; editing?: boolean }) {
  const [tab, setTab] = useState<'updated' | 'created'>('updated');
  const notes = useActiveNotes();
  const books = useLiveQuery(() => db.notebooks.toArray(), []) ?? [];
  const tasks = useLiveQuery(() => db.tasks.filter((t) => !!t.noteGuid).toArray(), []) ?? [];
  const counts = useMemo(() => taskCounts(tasks), [tasks]);
  const nbName = (g: string) => books.find((b) => b.guid === g)?.name ?? '';
  const list = [...notes].sort((a, b) => b[tab] - a[tab]).slice(0, wide ? 12 : 6);
  return (
    <div className="relative h-full">
      {!editing && (
        <div className="absolute -top-10 right-0 flex gap-0.5" role="group" aria-label="노트 순서">
          {(['updated', 'created'] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)} aria-pressed={tab === t} className={`h-7 rounded-md px-2.5 text-[13px] font-medium ${tab === t ? 'bg-surface text-ink' : 'text-ink-2 hover:text-ink'}`}>{t === 'updated' ? '최근 고친' : '최근 만든'}</button>
          ))}
        </div>
      )}
      <div className="flex h-full gap-2.5 overflow-x-auto pb-1">
        {list.map((n) => {
          const c = counts.get(n.guid);
          return (
            <button key={n.guid} onClick={() => actions.openNote(n.guid)}
              className="flex h-full w-[170px] shrink-0 flex-col rounded-lg bg-editor px-4 pb-3.5 pt-4 text-left shadow-[0_0_0_1px_rgba(0,0,0,.06)] transition hover:shadow-[0_0_0_1px_var(--line)]">
              <span className="truncate text-[13px] text-ink-2">{nbName(n.notebookGuid)}</span>
              <span className="mt-1 line-clamp-2 text-[14px] font-semibold leading-5 text-ink">{n.title || '제목 없음'}</span>
              <span className="mt-1.5 line-clamp-6 flex-1 text-[13px] leading-5 text-ink-2">{n.contentText?.slice(0, 240)}</span>
              {c && c.open + c.done > 0 && (
                <span className="mt-1.5 flex w-fit items-center gap-1 rounded-full bg-task/15 px-1.5 py-0.5 text-[11px] font-medium text-task"><CheckCircle2 size={11} /> {c.done}/{c.open + c.done}</span>
              )}
              <span className="mt-2 text-[12px] text-ink-2">{relTime(n[tab])}</span>
            </button>
          );
        })}
        <button onClick={actions.newNote} className="flex h-full w-[166px] shrink-0 flex-col items-center justify-center gap-3 rounded-lg bg-editor text-[14px] font-semibold text-ink shadow-[0_0_0_1px_rgba(0,0,0,.06)] hover:shadow-[0_0_0_1px_var(--line)]">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary text-on-primary"><FilePlus2 size={19} /></span>
          새 노트 만들기
        </button>
      </div>
    </div>
  );
}

// ── 스크래치 패드: 바로 적는 메모, 노트로 바꾸기 ──
const SCRATCH_COLORS: [string, string][] = [['yellow', '노랑'], ['blue', '파랑'], ['red', '빨강'], ['green', '초록']];

function ScratchWidget({ actions, editing }: { actions: HomeActions; editing?: boolean }) {
  const pref = useLiveQuery(() => db.prefs.get(PREF_GUIDS.scratch), []);
  const stored = ((pref?.value as { text?: string } | undefined)?.text ?? '') as string;
  const color = ((pref?.value as { color?: string } | undefined)?.color ?? 'yellow') as string;
  const [text, setText] = useState(stored);
  const editingRef = useRef(false);
  const timer = useRef<number>(undefined);
  const safe = useSafe();
  const { toast } = useDialogs();
  // 다른 기기에서 고친 것: 여기서 쓰는 중이 아닐 때만 반영
  useEffect(() => { if (!editingRef.current) setText(stored); }, [stored]);
  const saveNow = (v: string) => { clearTimeout(timer.current); editingRef.current = false; return safe(() => repo.setPref('scratch', { text: v, color })); };
  const change = (v: string) => {
    setText(v);
    editingRef.current = true;
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void saveNow(v), 600);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  const toNote = async () => {
    if (!text.trim()) return;
    const [first, ...rest] = text.trim().split('\n');
    const n = await safe(() => repo.createNote(undefined, { title: first.slice(0, 120), content: scratchToDoc(rest.join('\n').trim() || '') }));
    if (!n) return;
    await saveNow('');
    setText('');
    toast('스크래치 패드를 노트로 만들었습니다.', { label: '열기', run: () => actions.openNote(n.guid) });
  };
  return (
    <div className={`flex h-full flex-col rounded-lg p-4 sn-scratch-${color}`}>
      {editing && (
        <div role="radiogroup" aria-label="스크래치 패드 색" className="mb-2 flex items-center gap-2 text-[13px] text-ink-2">
          색
          {SCRATCH_COLORS.map(([id, label]) => (
            <button key={id} role="radio" aria-checked={color === id} aria-label={label} title={label}
              onClick={() => void safe(() => repo.setPref('scratch', { text, color: id }))}
              className={`h-5 w-5 rounded-full sn-scratch-${id} ${color === id ? 'ring-2 ring-ink' : 'ring-1 ring-line'}`} />
          ))}
        </div>
      )}
      <textarea readOnly={editing}
        value={text}
        onChange={(e) => change(e.target.value)}
        onBlur={() => { if (editingRef.current) void saveNow(text); }}
        placeholder="적어 보세요… (첫 줄은 노트 제목이 됩니다)"
        aria-label="스크래치 패드 내용"
        className="min-h-0 flex-1 resize-none bg-transparent text-[14px] leading-6 text-ink outline-none placeholder:text-ink/45"
      />
      <div className={`mt-2 flex items-center gap-2 ${text ? '' : 'hidden'}`}>
        <span className="flex-1 text-[12px] text-ink-3">{text.length ? `${text.length.toLocaleString('ko-KR')}자` : ''}</span>
        <button disabled={!text} onClick={async () => { await saveNow(''); setText(''); }} className="h-8 rounded-full px-3 text-[13px] text-ink-2 hover:bg-black/15 disabled:opacity-40">지우기</button>
        <button disabled={!text.trim()} onClick={toNote} className="h-8 rounded-full bg-primary px-3.5 text-[13px] font-semibold text-on-primary disabled:opacity-40">노트로 만들기</button>
      </div>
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
          <div className="truncate text-[15px] font-semibold text-ink">{today.title || '제목 없음'}</div>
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
            <span className="truncate text-[13px] text-ink">{n.title || '제목 없음'}</span>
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
            <button key={n.guid} onClick={() => { onPatch({ noteGuid: n.guid }); setChoosing(false); setQ(''); }} className="block w-full truncate rounded-md px-2 py-1.5 text-left text-[13px] text-ink hover:bg-surface/70">{n.title || '제목 없음'}</button>
          ))}
        </div>
        {note && <button onClick={() => setChoosing(false)} className="mt-1 self-end text-[12px] text-ink-2 hover:underline">취소</button>}
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col">
      <button onClick={() => actions.openNote(note.guid)} className="min-h-0 flex-1 overflow-hidden px-4 pt-3 text-left">
        <div className="mb-1 truncate text-[16px] font-semibold text-ink">{note.title || '제목 없음'}</div>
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
    if (s.kind === 'note') { const x = data.notes.find((n) => n.guid === s.id && n.active); return x && { key: s.id, label: x.title || '제목 없음', icon: <FileText size={14} />, go: () => actions.openNote(x.guid) }; }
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
function CapturedWidget({ actions }: { actions: HomeActions }) {
  const notes = useActiveNotes();
  const items = notes
    .filter((n) => n.resources?.length)
    .sort((a, b) => b.updated - a.updated)
    .flatMap((n) => n.resources!.map((r) => ({ n, r })))
    .slice(0, 12);
  if (!items.length) return <Empty>이미지나 파일을 넣은 노트가 여기에 보입니다</Empty>;
  return (
    <div className="p-1.5">
      {items.map(({ n, r }) => (
        <button key={`${n.guid}-${r.hash}`} onClick={() => actions.openNote(n.guid)} className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left hover:bg-surface/70">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-surface text-ink-2">{r.mime.startsWith('image/') ? <ImageIcon size={15} /> : <Paperclip size={15} />}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] text-ink">{r.fileName || (r.mime.startsWith('image/') ? '이미지' : '파일')}</span>
            <span className="block truncate text-[12px] text-ink-3">{n.title || '제목 없음'} · {relTime(n.updated)}</span>
          </span>
        </button>
      ))}
    </div>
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
