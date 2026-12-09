/**
 * 첨부 모아 보기 — 모든 노트에 든 이미지·PDF·문서·소리를 한 화면에. 종류·이름으로 거르고, 누르면 그 노트를 연다.
 * 첨부 목록은 노트마다 저장해 둔 resources(본문에서 뽑은 것)를 쓴다. 그림 미리보기는 이 기기(없으면 서버)에서 읽는다.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { ArrowDownWideNarrow, ArrowUpNarrowWide, File as FileIcon, FileText, Image as ImageIcon, Music, Paperclip, Search, X } from 'lucide-react';
import { Menu } from './Menu';
import { db } from '../db/db';
import { fileKind as kindOf, formatSize, type FileKind, type ResourceRef } from '../core/files';
import { myFiles } from './Editor';
import { relTime } from './view';

type Kind = 'all' | FileKind;
const KINDS: { id: Kind; label: string }[] = [
  { id: 'all', label: '전체' },
  { id: 'image', label: '이미지' },
  { id: 'pdf', label: 'PDF' },
  { id: 'doc', label: '문서' },
  { id: 'audio', label: '소리·영상' },
  { id: 'other', label: '기타' },
];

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

export function FilesPane({ onOpenNote }: { onOpenNote(guid: string): void }) {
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
        out.push({ r, noteGuid: n.guid, noteTitle: n.title || '제목 없음', updated: n.updated });
      }
    }
    return out;
  }, [notes]);
  const counts = useMemo(() => {
    const c: Record<Kind, number> = { all: all.length, image: 0, pdf: 0, doc: 0, audio: 0, other: 0 };
    for (const i of all) c[kindOf(i.r.mime)]++;
    return c;
  }, [all]);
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
    return all.filter((i) => (kind === 'all' || kindOf(i.r.mime) === kind) && (!s || (i.r.fileName || '').toLowerCase().includes(s) || i.noteTitle.toLowerCase().includes(s))).sort(cmp);
  }, [all, kind, q, sort]);
  const images = shown.filter((i) => kindOf(i.r.mime) === 'image');
  const others = shown.filter((i) => kindOf(i.r.mime) !== 'image');

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-editor">
      <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line px-6 py-4">
        <h1 className="flex items-center gap-2 text-[22px] font-semibold text-ink"><Paperclip size={20} /> 파일</h1>
        <span className="text-[13px] text-ink-3">{all.length}개</span>
        <div className="flex-1" />
        <Menu label={`정렬 (${SORT_LABEL[sort.key]})`} trigger={<span className="flex items-center px-1">{sort.dir === 'asc' ? <ArrowUpNarrowWide size={17} /> : <ArrowDownWideNarrow size={17} />}</span>}
          items={[
            ...(Object.keys(SORT_LABEL) as FileSortKey[]).map((k) => ({ label: (sort.key === k ? '✓ ' : '   ') + SORT_LABEL[k], onSelect: () => setSort({ ...sort, key: k, dir: k === 'title' || k === 'kind' ? 'asc' : 'desc' }) })),
            { label: (sort.dir === 'asc' ? '✓ ' : '   ') + '오름차순', separatorBefore: true, onSelect: () => setSort({ ...sort, dir: 'asc' }) },
            { label: (sort.dir === 'desc' ? '✓ ' : '   ') + '내림차순', onSelect: () => setSort({ ...sort, dir: 'desc' }) },
            { label: (sort.showSize ? '✓ ' : '   ') + '파일 크기 보이기', separatorBefore: true, onSelect: () => setSort({ ...sort, showSize: !sort.showSize }) },
            { label: (sort.showNote ? '✓ ' : '   ') + '들어 있는 노트 보이기', onSelect: () => setSort({ ...sort, showNote: !sort.showNote }) },
          ]} />
        <label className="flex h-9 w-[260px] items-center gap-2 rounded-full bg-surface px-3 text-ink-2">
          <Search size={15} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="파일·노트 이름으로 찾기" aria-label="파일 찾기" className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3" />
        </label>
      </header>
      <div className="flex shrink-0 gap-1.5 overflow-x-auto px-6 py-3" role="tablist" aria-label="파일 종류">
        {KINDS.map((k) => (
          <button key={k.id} role="tab" aria-selected={kind === k.id} onClick={() => setKind(k.id)} className={`h-8 shrink-0 rounded-full px-3.5 text-[13px] ${kind === k.id ? 'bg-primary font-semibold text-on-primary' : 'border border-line text-ink-2 hover:bg-surface'}`}>
            {k.label} {counts[k.id] > 0 && <span className="opacity-70">{counts[k.id]}</span>}
          </button>
        ))}
      </div>
      <div className="flex min-h-0 flex-1">
      <div className="min-w-0 flex-1 overflow-y-auto px-6 pb-10">
        {!shown.length && <div className="py-20 text-center text-[14px] text-ink-3">{all.length ? '맞는 파일이 없습니다' : '노트에 이미지나 파일을 넣으면 여기에 모입니다'}</div>}
        {images.length > 0 && (
          <section className="mb-6">
            {kind === 'all' && <h2 className="mb-2 text-[13px] font-semibold text-ink-2">이미지 {images.length}</h2>}
            <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3">
              {images.map((i) => <ImageTile key={`${i.noteGuid}|${i.r.hash}`} item={i} selected={sel === i} showNote={sort.showNote} onSelect={() => setSel(i)} onOpen={() => onOpenNote(i.noteGuid)} />)}
            </div>
          </section>
        )}
        {others.length > 0 && (
          <section>
            {kind === 'all' && images.length > 0 && <h2 className="mb-2 text-[13px] font-semibold text-ink-2">파일 {others.length}</h2>}
            <div className="overflow-hidden rounded-xl border border-line">
              {others.map((i) => {
                const k = kindOf(i.r.mime);
                const Icon = k === 'pdf' || k === 'doc' ? FileText : k === 'audio' ? Music : FileIcon;
                return (
                  <button key={`${i.noteGuid}|${i.r.hash}`} onClick={() => setSel(i)} onDoubleClick={() => onOpenNote(i.noteGuid)} aria-pressed={sel === i} className={`flex w-full items-center gap-3 border-b border-line px-4 py-2.5 text-left last:border-b-0 ${sel === i ? 'bg-surface' : 'hover:bg-surface'}`}>
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface text-ink-2"><Icon size={17} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] text-ink">{i.r.fileName || '파일'}</span>
                      {sort.showNote && <span className="block truncate text-[12px] text-ink-3">{i.noteTitle} · {relTime(i.updated)}</span>}
                    </span>
                    <span className="shrink-0 text-[12px] text-ink-3">{(i.r.mime.split('/')[1] ?? '').toUpperCase().slice(0, 8)}{sort.showSize && ` · ${formatSize(i.r.size)}`}</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>
      {sel && <FilePreview item={sel} onOpenNote={() => onOpenNote(sel.noteGuid)} onClose={() => setSel(null)} />}
      </div>
    </div>
  );
}

/** 오른쪽 미리보기 (Evernote 파일 화면처럼 고른 파일을 크게) */
function FilePreview({ item, onOpenNote, onClose }: { item: Item; onOpenNote(): void; onClose(): void }) {
  const [url, setUrl] = useState<string | null>(null);
  const k = kindOf(item.r.mime);
  useEffect(() => {
    let alive = true;
    setUrl(null);
    if (k === 'image' || k === 'pdf' || k === 'audio') myFiles.url(item.r.hash, item.r.mime).then((u) => alive && setUrl(u), () => {});
    return () => { alive = false; };
  }, [item.r.hash, item.r.mime, k]);
  return (
    <aside className="flex w-[420px] shrink-0 flex-col border-l border-line max-lg:hidden" aria-label="파일 미리보기">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-ink">{item.r.fileName || '파일'}</span>
        <button onClick={onClose} aria-label="미리보기 닫기" className="rounded-md p-1 text-ink-2 hover:bg-surface"><X size={16} /></button>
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

function ImageTile({ item, selected, showNote, onSelect, onOpen }: { item: Item; selected: boolean; showNote: boolean; onSelect(): void; onOpen(): void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    myFiles.url(item.r.hash, item.r.mime).then((u) => alive && setUrl(u), () => {});
    return () => { alive = false; };
  }, [item.r.hash, item.r.mime]);
  return (
    <button onClick={onSelect} onDoubleClick={onOpen} aria-pressed={selected} title={`${item.r.fileName || '이미지'} — ${item.noteTitle} (두 번 누르면 노트 열기)`} className={`group overflow-hidden rounded-xl border text-left hover:border-accent ${selected ? 'border-accent ring-1 ring-accent' : 'border-line'}`}>
      <div className="flex aspect-[4/3] items-center justify-center bg-surface">
        {url ? <img src={url} alt={item.r.fileName || ''} loading="lazy" className="h-full w-full object-cover" /> : <ImageIcon size={22} className="text-ink-3" />}
      </div>
      <div className="px-2.5 py-1.5">
        <div className="truncate text-[12px] text-ink">{item.r.fileName || '이미지'}</div>
        {showNote && <div className="truncate text-[11px] text-ink-3">{item.noteTitle}</div>}
      </div>
    </button>
  );
}
