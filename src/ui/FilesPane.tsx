/**
 * 첨부 모아 보기 — 모든 노트에 든 이미지·PDF·문서·소리를 한 화면에. 종류·이름으로 거르고, 누르면 그 노트를 연다.
 * 첨부 목록은 노트마다 저장해 둔 resources(본문에서 뽑은 것)를 쓴다. 그림 미리보기는 이 기기(없으면 서버)에서 읽는다.
 */
import { noteTitle } from '../core/diary';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ArrowDownWideNarrow, ArrowUpNarrowWide, Download, File as FileIcon, FilePlus2, FileText, Image as ImageIcon, Music, Search } from 'lucide-react';
import { Menu } from './Menu';
import { EmptyNotesArt } from './EmptyArt';
import { db } from '../db/db';
import { fileKind as kindOf, formatSize, type FileKind, type ResourceRef } from '../core/files';
import { myFiles } from './Editor';
import { relTime } from './view';

/** Evernote 파일 화면처럼 세 갈래: 파일(전부) · 미디어(사진·소리·영상) · 문서(PDF·문서) */
type Kind = 'all' | 'media' | 'docs';
const KINDS: { id: Kind; label: string; has: FileKind[] }[] = [
  { id: 'all', label: '파일', has: [] },
  { id: 'media', label: '미디어', has: ['image', 'audio'] },
  { id: 'docs', label: '문서', has: ['pdf', 'doc'] },
];
const fmtTotal = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`);

type FileSortKey = 'recent' | 'title' | 'size' | 'kind';
interface FileSort { key: FileSortKey; dir: 'asc' | 'desc'; showSize: boolean; showNote: boolean }
const DEFAULT_SORT: FileSort = { key: 'recent', dir: 'desc', showSize: true, showNote: true };
const SORT_LABEL: Record<FileSortKey, string> = { recent: '최근', title: '이름', size: '파일 크기', kind: '파일 종류' };

interface Item {
  r: ResourceRef;
  noteGuid: string;
  noteTitle: string;
  updated: number;
}

export function FilesPane({ onOpenNote, onAddFile }: { onOpenNote(guid: string): void; /** 파일 추가: 새 노트에 파일을 넣는다 (Evernote 'Add file') */ onAddFile?(): void }) {
  const notes = useLiveQuery(() => db.notes.filter((n) => n.active && !!n.resources?.length).toArray(), []);
  const [kind, setKind] = useState<Kind>('all');
  const [q, setQ] = useState('');
  const [sort, setSortRaw] = useState<FileSort>(() => { try { return { ...DEFAULT_SORT, ...JSON.parse(localStorage.getItem('sn.files.sort') ?? '{}') }; } catch { return DEFAULT_SORT; } });
  const setSort = (x: FileSort) => { setSortRaw(x); localStorage.setItem('sn.files.sort', JSON.stringify(x)); };
  const [sel, setSel] = useState<Item | null>(null);
  const all = useMemo<Item[]>(() => {
    const seen = new Set<string>();
    const out: Item[] = [];
    for (const n of [...(notes ?? [])].sort((a, b) => b.updated - a.updated)) {
      for (const r of n.resources ?? []) {
        const key = `${n.guid}|${r.hash}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ r, noteGuid: n.guid, noteTitle: noteTitle(n), updated: n.updated });
      }
    }
    return out;
  }, [notes]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const sign = sort.dir === 'asc' ? 1 : -1;
    const cmp = (a: Item, b: Item) => {
      switch (sort.key) {
        case 'recent': return (a.updated - b.updated) * sign;
        case 'title': return (a.r.fileName || '').localeCompare(b.r.fileName || '', 'ko') * sign;
        case 'size': return ((a.r.size ?? 0) - (b.r.size ?? 0)) * sign;
        case 'kind': return (kindOf(a.r.mime).localeCompare(kindOf(b.r.mime)) || a.r.mime.localeCompare(b.r.mime)) * sign || b.updated - a.updated;
      }
    };
    return all.filter((i) => (kind === 'all' || KINDS.find((k) => k.id === kind)!.has.includes(kindOf(i.r.mime))) && (!s || (i.r.fileName || '').toLowerCase().includes(s) || i.noteTitle.toLowerCase().includes(s))).sort(cmp);
  }, [all, kind, q, sort]);

  // 좁은 화면은 목록과 미리보기를 하나씩: 파일을 누르면 미리보기, '파일'을 누르면 목록
  const [detail, setDetail] = useState(false);
  const current = sel && shown.includes(sel) ? sel : shown[0] ?? null;
  return (
    <div className="flex min-w-0 flex-1">
      {/* Evernote 파일 화면: 왼쪽 목록 칸(제목·종류·찾기·목록) + 오른쪽 미리보기 */}
      <section aria-label="파일 목록" className={`ml-2 flex w-[348px] shrink-0 flex-col max-md:mx-2 max-md:w-auto max-md:min-w-0 max-md:shrink max-md:grow ${detail ? 'max-md:hidden' : ''}`}>
        <header className="pb-2 pt-5">
          <div className="flex items-baseline gap-2 px-1">
            <h1 className="text-[22px] font-semibold leading-7 text-ink">파일</h1>
            <span className="text-[13px] text-ink-3">{all.length}</span>
            {all.length > 0 && <span className="ml-auto text-[12px] text-ink-3">전체 크기: {fmtTotal(all.reduce((a, i) => a + (i.r.size ?? 0), 0))}</span>}
          </div>
          <div className="mt-2 flex items-center gap-1">
            <div className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto" role="tablist" aria-label="파일 종류">
              {KINDS.map((k) => (
                <button key={k.id} role="tab" aria-selected={kind === k.id} onClick={() => setKind(k.id)}
                  className={`h-8 shrink-0 rounded-full px-3 text-[13px] font-medium ${kind === k.id ? 'text-ink ring-1 ring-line' : 'text-ink-2 hover:text-ink'}`}>{k.label}</button>
              ))}
            </div>
            {onAddFile && <button onClick={onAddFile} title="파일 추가" aria-label="파일 추가" className="flex h-7 w-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface hover:text-ink"><FilePlus2 size={17} /></button>}
            <div className="[&>div>button]:h-7 [&>div>button]:w-7">
              <Menu label={`정렬 (${SORT_LABEL[sort.key]})`} header="정렬 기준" trigger={sort.dir === 'asc' ? <ArrowUpNarrowWide size={16} /> : <ArrowDownWideNarrow size={16} />}
                items={[
                  ...(Object.keys(SORT_LABEL) as FileSortKey[]).map((k) => ({ label: (sort.key === k ? '✓ ' : '   ') + SORT_LABEL[k], onSelect: () => setSort({ ...sort, key: k, dir: k === 'title' || k === 'kind' ? 'asc' : 'desc' }) })),
                  { label: (sort.dir === 'asc' ? '✓ ' : '   ') + '오름차순', separatorBefore: true, onSelect: () => setSort({ ...sort, dir: 'asc' }) },
                  { label: (sort.dir === 'desc' ? '✓ ' : '   ') + '내림차순', onSelect: () => setSort({ ...sort, dir: 'desc' }) },
                  { label: (sort.showSize ? '✓ ' : '   ') + '파일 크기 보이기', separatorBefore: true, onSelect: () => setSort({ ...sort, showSize: !sort.showSize }) },
                  { label: (sort.showNote ? '✓ ' : '   ') + '들어 있는 노트 보이기', onSelect: () => setSort({ ...sort, showNote: !sort.showNote }) },
                ]} />
            </div>
          </div>
          <label className="mt-3 flex h-10 items-center gap-2 rounded-lg border border-line px-3 text-ink-2 focus-within:border-accent">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="파일 찾기…" aria-label="파일 찾기" className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-3" />
            <Search size={15} />
          </label>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto pb-6">
          {!shown.length ? (
            <div className="flex h-full flex-col items-center justify-center px-6 pb-16 text-center">
              <EmptyNotesArt className="h-[124px] w-[156px] shrink-0" />
              <p className="mt-4 text-[15px] font-semibold text-ink">{all.length ? '맞는 파일이 없습니다' : '중요한 파일을 한곳에서 보세요'}</p>
              <p className="mt-1 text-[13px] leading-5 text-ink-2">{all.length ? '다른 낱말로 찾아 보세요.' : '노트에 사진·PDF·파일을 넣으면 여기에 모입니다.'}</p>
            </div>
          ) : shown.map((i) => <FileRow key={`${i.noteGuid}|${i.r.hash}`} item={i} selected={current === i} showNote={sort.showNote} showSize={sort.showSize} onSelect={() => { setSel(i); setDetail(true); }} onOpen={() => onOpenNote(i.noteGuid)} />)}
        </div>
      </section>
      <div className={`my-1.5 ml-2 mr-1.5 flex min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-line/70 bg-editor shadow-pop ${detail ? '' : 'max-md:hidden'}`}>
        <button onClick={() => setDetail(false)} className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-3 text-left text-[13.5px] text-ink-2 md:hidden"><ChevronLeft size={16} /> 파일</button>
        {current ? <FilePreview item={current} onOpenNote={() => onOpenNote(current.noteGuid)} />
          : <div className="flex flex-1 flex-col items-center justify-center text-center"><p className="text-[15px] font-semibold text-ink">미리보기 없음</p><p className="mt-1 text-[13px] text-ink-2">{all.length ? '다른 낱말로 찾아 보세요.' : '파일을 고르면 여기에 크게 보입니다.'}</p></div>}
      </div>
    </div>
  );
}

/** 목록 한 줄: 작은 미리보기(사진은 그림, 나머지는 종류 아이콘) · 이름 · 노트 */
function FileRow({ item, selected, showNote, showSize, onSelect, onOpen }: { item: Item; selected: boolean; showNote: boolean; showSize: boolean; onSelect(): void; onOpen(): void }) {
  const k = kindOf(item.r.mime);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (k !== 'image') return;
    let alive = true;
    myFiles.url(item.r.hash, item.r.mime).then((u) => alive && setUrl(u), () => {});
    return () => { alive = false; };
  }, [item.r.hash, item.r.mime, k]);
  const Icon = k === 'image' ? ImageIcon : k === 'pdf' || k === 'doc' ? FileText : k === 'audio' ? Music : FileIcon;
  return (
    <button onClick={onSelect} onDoubleClick={onOpen} aria-pressed={selected} title={`${item.r.fileName || '파일'} — ${item.noteTitle} (두 번 누르면 노트 열기)`}
      className={`mb-1 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left ${selected ? 'bg-editor ring-1 ring-line' : 'hover:bg-surface/60'}`}>
      <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface text-ink-2">
        {url ? <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" /> : <Icon size={18} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold text-ink">{item.r.fileName || (k === 'image' ? '이미지' : '파일')}</span>
        <span className="block truncate text-[12px] text-ink-2">{[showNote ? item.noteTitle : null, relTime(item.updated), showSize ? formatSize(item.r.size) : null].filter(Boolean).join(' · ')}</span>
      </span>
    </button>
  );
}

/** 오른쪽 미리보기 (Evernote 파일 화면처럼 고른 파일을 크게) */
function FilePreview({ item, onOpenNote }: { item: Item; onOpenNote(): void }) {
  const [url, setUrl] = useState<string | null>(null);
  const k = kindOf(item.r.mime);
  useEffect(() => {
    let alive = true;
    setUrl(null);
    if (k === 'image' || k === 'pdf' || k === 'audio') myFiles.url(item.r.hash, item.r.mime).then((u) => alive && setUrl(u), () => {});
    return () => { alive = false; };
  }, [item.r.hash, item.r.mime, k]);
  return (
    <aside className="flex min-h-0 flex-1 flex-col" aria-label="파일 미리보기">
      {/* Evernote 미리보기 머리: ⤓ 받기 │ 노트 경로 … [노트로 가기] */}
      <div className="flex h-[62px] shrink-0 items-center gap-2 px-4">
        <a href={url ?? undefined} download={item.r.fileName || '파일'} aria-label="파일 받기" title="파일 받기"
          onClick={(e) => { if (!url) { e.preventDefault(); void myFiles.url(item.r.hash, item.r.mime).then((u) => { if (!u) return; const a = document.createElement('a'); a.href = u; a.download = item.r.fileName || '파일'; a.click(); }); } }}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-surface hover:text-ink"><Download size={16} /></a>
        <span className="h-4 w-px shrink-0 bg-line" />
        <span className="min-w-0 flex-1 truncate text-[13px] text-ink-2">{item.noteTitle}<span className="mx-1.5">›</span>{item.r.fileName || '파일'}</span>
        <button onClick={onOpenNote} className="h-[34px] shrink-0 rounded-lg bg-primary px-3 text-[12px] font-semibold text-on-primary hover:brightness-105">노트로 가기</button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-surface/40 p-4">
        {k === 'image' && url ? <img src={url} alt={item.r.fileName || ''} className="max-h-full max-w-full rounded-lg object-contain" />
          : k === 'pdf' && url ? <iframe src={url} title={item.r.fileName || 'PDF'} className="h-full w-full rounded-lg bg-white" />
          : k === 'audio' && url ? (item.r.mime.startsWith('video/') ? <video src={url} controls className="max-h-full max-w-full" /> : <audio src={url} controls />)
          : <div className="text-center text-[13px] text-ink-3"><FileIcon size={40} className="mx-auto mb-2" />미리보기를 할 수 없는 파일이에요</div>}
      </div>
      <div className="space-y-1 border-t border-line px-4 py-3 text-[13px] text-ink-2">
        <div>{(item.r.mime.split('/')[1] ?? '').toUpperCase()} · {formatSize(item.r.size)}</div>
        <button onClick={onOpenNote} className="flex max-w-full items-center gap-1 truncate text-link hover:underline"><FileText size={13} className="shrink-0" /> <span className="truncate">{item.noteTitle}</span> 노트 열기</button>
      </div>
    </aside>
  );
}
