/**
 * 일기 화면 (Journey 같은 여행 기록): 타임라인 · 달력 · 지도 · 사진 네 가지로 다시 보기.
 * 일기를 고르면 오른쪽(좁은 화면은 전체)에 편집기가 열린다. '몇 년 전 오늘'이 있으면 위에 보인다.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Share2, CalendarDays, ChevronLeft, ChevronRight, Images, List, Map as MapIcon, MapPin, MoreHorizontal, NotebookPen, Plus, Search, Users } from 'lucide-react';
import { db } from '../../db/db';
import { createDiary, importJourneyFile } from '../../db/diary';
import { autoTitle, dayKey, formatDiaryDate, imageHashes, isDiary, throwbacks, weatherLine, type DiaryNote } from '../../core/diary';
import { useGrowing } from '../useGrowing';
import { useThumb } from './thumbs';
import { sweepMissing } from './autofill';
import { Menu } from '../Menu';
import { useDialogs } from '../dialogs';
import { EmptyNotesArt } from '../EmptyArt';

const DiaryMap = lazy(() => import('./DiaryMap'));
const DiaryShareDialog = lazy(() => import('./DiaryShareDialog').then((m) => ({ default: m.DiaryShareDialog })));

type Mode = 'timeline' | 'calendar' | 'map' | 'photos';
const MODES: { id: Mode; label: string; icon: ReactNode }[] = [
  { id: 'timeline', label: '타임라인', icon: <List size={14} /> },
  { id: 'calendar', label: '달력', icon: <CalendarDays size={14} /> },
  { id: 'map', label: '지도', icon: <MapIcon size={14} /> },
  { id: 'photos', label: '사진', icon: <Images size={14} /> },
];
const MODE_KEY = 'sn.diary.mode';
const titleOf = (n: DiaryNote) => n.title || autoTitle(n.diary) || '일기';

export function DiaryPane({ narrow, syncNow, renderEditor }: { narrow: boolean; syncNow?: () => Promise<unknown>; renderEditor(guid: string, onClosed: () => void): ReactNode }) {
  const all = useLiveQuery(async () => (await db.notes.filter((n) => n.active && isDiary(n)).toArray()) as DiaryNote[], []);
  const list = useMemo(() => [...(all ?? [])].sort((a, b) => b.diary.occurredAt - a.diary.occurredAt), [all]);
  const [mode, setModeRaw] = useState<Mode>(() => (localStorage.getItem(MODE_KEY) as Mode) || 'timeline');
  const setMode = (m: Mode) => { setModeRaw(m); localStorage.setItem(MODE_KEY, m); };
  const [selected, setSelected] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const { toast } = useDialogs();
  const fileRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);

  // 서버에 닿으면 빠진 장소 이름·날씨 채우기
  const swept = useRef(false);
  useEffect(() => {
    if (!all || swept.current) return;
    swept.current = true;
    void sweepMissing(list);
  }, [all]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const on = () => void sweepMissing(list);
    window.addEventListener('online', on);
    return () => window.removeEventListener('online', on);
  }, [list]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return list;
    return list.filter((n) => [n.title, n.contentText, n.diary.placeName, ...(Array.isArray(n.diary.people) ? n.diary.people : []), dayKey(n.diary.occurredAt)].some((x) => typeof x === 'string' && x.toLowerCase().includes(s)));
  }, [list, q]);
  const tb = useMemo(() => throwbacks(list), [list]);

  const newDiary = async () => {
    try {
      const n = await createDiary();
      setSelected(n.guid);
    } catch (e) { toast(String((e as Error).message ?? e)); }
  };
  const onImport = async (f: File | undefined) => {
    if (!f) return;
    setImporting('Journey ZIP 읽는 중…');
    try {
      const r = await importJourneyFile(f, undefined, setImporting);
      const extra = [r.skippedDuplicates && `이미 있던 ${r.skippedDuplicates}개 건너뜀`, r.missingPhotos && `ZIP에 없는 사진 ${r.missingPhotos}장`, r.skippedFiles && `너무 큰 파일 ${r.skippedFiles}개 건너뜀`].filter(Boolean).join(', ');
      toast(`일기 ${r.entries}개 · 사진 ${r.photos}장을 가져왔습니다${extra ? ` (${extra})` : ''}`);
    } catch (e) {
      toast(String((e as Error).message ?? e));
    } finally {
      setImporting(null);
    }
  };
  const close = useCallback(() => setSelected(null), []);
  const sel = selected && list.some((n) => n.guid === selected) ? selected : null;

  if (narrow && sel) {
    return (
      <div className="flex min-w-0 flex-1 flex-col bg-editor">
        <div className="flex h-10 shrink-0 items-center border-b border-line px-2">
          <button onClick={close} className="flex h-8 items-center gap-1 rounded-md px-2 text-[13.5px] text-ink-2 hover:text-ink"><ChevronLeft size={16} /> 일기</button>
        </div>
        <div className="flex min-h-0 flex-1">{renderEditor(sel, close)}</div>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-1">
      <section aria-label="일기" className={`flex min-w-0 flex-col ${sel && !narrow ? 'w-[min(520px,46%)] shrink-0' : 'flex-1'}`}>
        <header className="shrink-0 px-4 pb-2 pt-5">
          <div className="flex items-center gap-2">
            <NotebookPen size={20} className="text-ink-2" />
            <h1 className="text-[22px] font-semibold leading-7 text-ink">일기</h1>
            <span className="text-[13px] text-ink-3">{list.length}</span>
            <div className="ml-auto flex items-center gap-1">
              {list.length > 0 && <button onClick={() => setSharing(true)} title="공유·내보내기" aria-label="공유·내보내기" className="flex h-8 w-8 items-center justify-center rounded-full text-ink-2 hover:bg-surface hover:text-ink"><Share2 size={16} /></button>}
              <button onClick={() => void newDiary()} className="flex h-8 items-center gap-1 rounded-full bg-primary px-3 text-[13px] font-medium text-on-primary"><Plus size={15} /> 새 일기</button>
              <Menu label="일기 더보기" trigger={<MoreHorizontal size={17} />} items={[
                { label: '공유·내보내기 (링크·Word·PDF)…', onSelect: () => setSharing(true) },
                { label: 'Journey에서 가져오기 (ZIP)…', onSelect: () => fileRef.current?.click() },
              ]} />
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <div className="flex gap-0.5" role="tablist" aria-label="보기">
              {MODES.map((m) => (
                <button key={m.id} role="tab" aria-selected={mode === m.id} onClick={() => setMode(m.id)}
                  className={`flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium ${mode === m.id ? 'text-ink ring-1 ring-line' : 'text-ink-2 hover:text-ink'}`}>{m.icon}{m.label}</button>
              ))}
            </div>
            <label className="flex h-8 min-w-[140px] flex-1 items-center gap-2 rounded-full border border-line px-3 text-ink-2 focus-within:border-accent">
              <Search size={14} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="본문·장소·사람 찾기" aria-label="일기 찾기" className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3" />
            </label>
          </div>
          {importing && <p className="mt-2 text-[12.5px] text-ink-2" role="status">{importing}</p>}
          <input ref={fileRef} type="file" accept=".zip,application/zip" hidden onChange={(e) => { void onImport(e.target.files?.[0]); e.target.value = ''; }} />
        </header>
        {tb.length > 0 && mode === 'timeline' && !q && (
          <div className="mx-4 mb-2 rounded-lg border border-accent/30 bg-accent/5 px-3 py-2">
            <div className="text-[12px] font-semibold text-accent">오늘의 추억</div>
            <div className="mt-1 flex gap-2 overflow-x-auto">
              {tb.map(({ years, note }) => (
                <button key={note.guid} onClick={() => setSelected(note.guid)} className="flex shrink-0 items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-surface">
                  <Cover note={note} className="h-9 w-9 rounded-md" />
                  <span><span className="block text-[12.5px] font-medium text-ink">{years}년 전 오늘</span><span className="block max-w-[180px] truncate text-[12px] text-ink-2">{titleOf(note)}</span></span>
                </button>
              ))}
            </div>
          </div>
        )}
        <div className={`min-h-0 flex-1 ${mode === 'map' ? 'flex px-3 pb-3' : 'overflow-y-auto px-3 pb-8'}`}>
          {all === undefined ? null : !list.length ? (
            <Empty onNew={() => void newDiary()} onImport={() => fileRef.current?.click()} />
          ) : mode === 'timeline' ? (
            <Timeline list={shown} selected={sel} onSelect={setSelected} />
          ) : mode === 'calendar' ? (
            <MonthGrid list={shown} selected={sel} onSelect={setSelected} />
          ) : mode === 'map' ? (
            <Suspense fallback={<p className="p-4 text-[13px] text-ink-3">지도를 불러오는 중…</p>}>
              <DiaryMap list={shown} selected={sel} onOpen={setSelected} title={titleOf} />
            </Suspense>
          ) : (
            <Photos list={shown} onSelect={setSelected} />
          )}
        </div>
      </section>
      {sharing && <Suspense fallback={null}><DiaryShareDialog all={list} initial={q.trim() ? shown : []} syncNow={syncNow} onClose={() => setSharing(false)} /></Suspense>}
      {sel && !narrow && (
        <div className="my-1.5 ml-2 mr-1.5 flex min-w-0 flex-1 overflow-hidden rounded-lg border border-line/70 bg-editor shadow-pop">{renderEditor(sel, close)}</div>
      )}
    </div>
  );
}

function Empty({ onNew, onImport }: { onNew(): void; onImport(): void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center px-6 pb-16 text-center">
      <EmptyNotesArt className="h-[124px] w-[156px] shrink-0" />
      <p className="mt-4 text-[15px] font-semibold text-ink">여행과 하루를 기록해 보세요</p>
      <p className="mt-1 max-w-[360px] text-[13px] leading-5 text-ink-2">사진을 넣으면 찍은 날짜와 장소가 저절로 채워지고, 그날 날씨도 붙습니다. 서버가 꺼져 있어도 이 기기에 먼저 저장됩니다.</p>
      <div className="mt-4 flex gap-2">
        <button onClick={onNew} className="h-9 rounded-full bg-primary px-4 text-[13px] font-medium text-on-primary">새 일기</button>
        <button onClick={onImport} className="h-9 rounded-full border border-line px-4 text-[13px] font-medium text-ink hover:bg-surface">Journey에서 가져오기</button>
      </div>
    </div>
  );
}

function Cover({ note, className, size = 160 }: { note: DiaryNote; className?: string; size?: number }) {
  const hash = useMemo(() => imageHashes(note.content)[0] ?? null, [note.content]);
  const url = useThumb(hash, size);
  return (
    <span className={`block shrink-0 overflow-hidden bg-surface ${className ?? ''}`}>
      {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : hash ? null : <span className="flex h-full w-full items-center justify-center text-ink-3"><NotebookPen size={16} /></span>}
    </span>
  );
}

const monthLabel = (t: number) => { const d = new Date(t); return `${d.getFullYear()}년 ${d.getMonth() + 1}월`; };

function Timeline({ list, selected, onSelect }: { list: DiaryNote[]; selected: string | null; onSelect(g: string): void }) {
  // 일기 수백 개의 줄과 사진을 한꺼번에 그리지 않고, 아래로 내려갈 때 이어서 그린다
  const grow = useGrowing(list.length, 60);
  if (!list.length) return <p className="p-4 text-[13px] text-ink-3">맞는 일기가 없습니다.</p>;
  const out: ReactNode[] = [];
  let month = '';
  for (const n of list.slice(0, grow.limit)) {
    const m = monthLabel(n.diary.occurredAt);
    if (m !== month) { month = m; out.push(<h2 key={`m-${m}`} className="sticky top-0 z-[1] bg-panel/95 px-1 pb-1 pt-3 text-[12.5px] font-semibold text-ink-2">{m}</h2>); }
    const d = new Date(n.diary.occurredAt);
    const photos = imageHashes(n.content).length;
    out.push(
      <button key={n.guid} onClick={() => onSelect(n.guid)} aria-pressed={selected === n.guid}
        className={`mb-1.5 flex w-full gap-3 rounded-xl p-2.5 text-left ${selected === n.guid ? 'bg-editor ring-1 ring-line' : 'hover:bg-surface/70'}`}>
        <span className="flex w-10 shrink-0 flex-col items-center pt-0.5">
          <span className="text-[20px] font-semibold leading-6 text-ink">{d.getDate()}</span>
          <span className="text-[11px] text-ink-3">{['일', '월', '화', '수', '목', '금', '토'][d.getDay()]}</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold text-ink">{titleOf(n)}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-ink-2">
            <span>{String(d.getHours()).padStart(2, '0')}:{String(d.getMinutes()).padStart(2, '0')}</span>
            {n.diary.placeName && <span className="flex min-w-0 items-center gap-0.5"><MapPin size={11} /><span className="truncate">{n.diary.placeName}</span></span>}
            {n.diary.weather && <span>{weatherLine(n.diary.weather)}</span>}
            {Array.isArray(n.diary.people) && n.diary.people.length > 0 && <span className="flex items-center gap-0.5"><Users size={11} />{n.diary.people.join(', ')}</span>}
            {photos > 1 && <span className="flex items-center gap-0.5"><Images size={11} />{photos}</span>}
          </span>
          {n.contentText.trim() && <span className="sn-ko mt-1 line-clamp-2 text-[12.5px] leading-[18px] text-ink-2">{n.contentText.slice(0, 240)}</span>}
        </span>
        <Cover note={n} className="h-[76px] w-[76px] rounded-lg" />
      </button>,
    );
  }
  return (
    <>
      {out}
      {grow.hasMore && <button ref={grow.ref} onClick={grow.more} className="mx-auto mt-3 block h-8 rounded-full border border-line px-4 text-[13px] text-ink hover:bg-surface">더 보기 ({grow.left})</button>}
    </>
  );
}

function MonthGrid({ list, selected, onSelect }: { list: DiaryNote[]; selected: string | null; onSelect(g: string): void }) {
  const [cursor, setCursor] = useState(() => { const d = new Date(list[0]?.diary.occurredAt ?? Date.now()); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [day, setDay] = useState<string | null>(null);
  const byDay = useMemo(() => {
    const m = new Map<string, DiaryNote[]>();
    for (const n of list) { const k = dayKey(n.diary.occurredAt); m.set(k, [...(m.get(k) ?? []), n]); }
    for (const v of m.values()) v.sort((a, b) => a.diary.occurredAt - b.diary.occurredAt);
    return m;
  }, [list]);
  const y = cursor.getFullYear();
  const mo = cursor.getMonth();
  const first = new Date(y, mo, 1).getDay();
  const days = new Date(y, mo + 1, 0).getDate();
  const cells = Array.from({ length: Math.ceil((first + days) / 7) * 7 }, (_, i) => i - first + 1);
  const today = dayKey(Date.now());
  const monthCount = [...byDay.entries()].filter(([k]) => k.startsWith(`${y}-${String(mo + 1).padStart(2, '0')}`)).reduce((s, [, v]) => s + v.length, 0);
  const dayList = day ? byDay.get(day) ?? [] : [];
  return (
    <div className="pt-2">
      <div className="mb-2 flex items-center gap-1 px-1">
        <button aria-label="이전 달" onClick={() => setCursor(new Date(y, mo - 1, 1))} className="flex h-8 w-8 items-center justify-center rounded-md text-ink-2 hover:bg-surface"><ChevronLeft size={16} /></button>
        <span className="min-w-[110px] text-center text-[15px] font-semibold text-ink">{y}년 {mo + 1}월</span>
        <button aria-label="다음 달" onClick={() => setCursor(new Date(y, mo + 1, 1))} className="flex h-8 w-8 items-center justify-center rounded-md text-ink-2 hover:bg-surface"><ChevronRight size={16} /></button>
        <span className="ml-2 text-[12px] text-ink-3">일기 {monthCount}개</span>
        <button onClick={() => { const d = new Date(); setCursor(new Date(d.getFullYear(), d.getMonth(), 1)); }} className="ml-auto h-7 rounded-full px-2.5 text-[12px] text-ink-2 hover:bg-surface">오늘</button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-ink-3">{['일', '월', '화', '수', '목', '금', '토'].map((w) => <span key={w}>{w}</span>)}</div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {cells.map((n, i) => {
          if (n < 1 || n > days) return <span key={i} />;
          const k = `${y}-${String(mo + 1).padStart(2, '0')}-${String(n).padStart(2, '0')}`;
          const items = byDay.get(k) ?? [];
          const has = items.length > 0;
          return (
            <button key={i} disabled={!has} aria-label={`${mo + 1}월 ${n}일${has ? ` 일기 ${items.length}개` : ''}`} aria-pressed={day === k}
              onClick={() => { setDay(k); if (items.length === 1) onSelect(items[0].guid); }}
              className={`relative aspect-square overflow-hidden rounded-md text-left ${has ? 'ring-1 ring-line hover:ring-accent' : 'bg-surface/40'} ${day === k || items.some((x) => x.guid === selected) ? 'ring-2 ring-accent' : ''}`}>
              {has && <Cover note={items.find((x) => imageHashes(x.content).length) ?? items[0]} size={120} className="absolute inset-0 h-full w-full" />}
              <span className={`absolute left-1 top-0.5 text-[11.5px] font-semibold ${has ? 'rounded bg-black/35 px-1 text-white' : k === today ? 'text-accent' : 'text-ink-3'}`}>{n}</span>
              {items.length > 1 && <span className="absolute bottom-0.5 right-1 rounded bg-black/45 px-1 text-[10.5px] text-white">{items.length}</span>}
            </button>
          );
        })}
      </div>
      {dayList.length > 1 && (
        <div className="mt-3">
          <h3 className="px-1 text-[12.5px] font-semibold text-ink-2">{formatDiaryDate(dayList[0].diary.occurredAt, false)}</h3>
          <Timeline list={dayList} selected={selected} onSelect={onSelect} />
        </div>
      )}
    </div>
  );
}

function Photos({ list, onSelect }: { list: DiaryNote[]; onSelect(g: string): void }) {
  const items = useMemo(() => list.flatMap((n) => imageHashes(n.content).map((hash) => ({ hash, n }))), [list]);
  const [limit, setLimit] = useState(120);
  if (!items.length) return <p className="p-4 text-[13px] text-ink-3">사진이 든 일기가 없습니다.</p>;
  return (
    <div className="pt-2">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-1">
        {items.slice(0, limit).map(({ hash, n }) => <PhotoCell key={`${n.guid}|${hash}`} hash={hash} title={`${titleOf(n)} · ${formatDiaryDate(n.diary.occurredAt, false)}`} onClick={() => onSelect(n.guid)} />)}
      </div>
      {items.length > limit && <button onClick={() => setLimit((l) => l + 120)} className="mx-auto mt-3 block h-8 rounded-full border border-line px-4 text-[13px] text-ink hover:bg-surface">더 보기 ({items.length - limit})</button>}
    </div>
  );
}

function PhotoCell({ hash, title, onClick }: { hash: string; title: string; onClick(): void }) {
  const url = useThumb(hash, 240);
  return (
    <button onClick={onClick} title={title} aria-label={title} className="aspect-square overflow-hidden rounded-md bg-surface hover:opacity-90">
      {url && <img src={url} alt="" className="h-full w-full object-cover" />}
    </button>
  );
}
