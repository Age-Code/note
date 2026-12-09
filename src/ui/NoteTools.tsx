/**
 * 편집기 보조 화면: 노트 안 찾기·바꾸기 막대, 노트 정보 창, 글자색·형광펜 고르기.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/react';
import { ChevronDown, ChevronUp, Info, X } from 'lucide-react';
import type { Note, Notebook, Tag } from '../core/types';
import { clearFind, findState, replaceAll, replaceCurrent, setFindQuery, stepFind } from './findInNote';
import { HIGHLIGHTS, TEXT_COLORS } from './formatKit';
import { keyLabel } from '../desktop/platform';

export function FindBar({ editor, canReplace, onClose, toast }: { editor: Editor; canReplace: boolean; onClose(): void; toast(m: string): void }) {
  const [query, setQuery] = useState(() => {
    const { from, to, empty } = editor.state.selection;
    const sel = empty ? '' : editor.state.doc.textBetween(from, to, ' ');
    return sel.length <= 80 && !sel.includes('\n') ? sel : '';
  });
  const [replace, setReplace] = useState('');
  const [showReplace, setShowReplace] = useState(false);
  const [caseSensitive, setCase] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const s = findState(editor.state);

  useEffect(() => { inputRef.current?.focus(); inputRef.current?.select(); }, []);
  useEffect(() => { setFindQuery(editor, query, caseSensitive); }, [query, caseSensitive, editor]);
  useEffect(() => () => clearFind(editor), [editor]);

  const close = () => { onClose(); editor.commands.focus(); };
  // 버튼이 비활성으로 바뀌어 포커스가 body로 빠져도 Esc로 닫히게.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const a = document.activeElement;
      if (a && a !== document.body) return;
      e.preventDefault(); close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });
  const btn = 'flex h-7 w-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface hover:text-ink disabled:opacity-40';
  return (
    <div className="absolute right-4 top-[60px] z-30 w-[360px] max-w-[calc(100%-32px)] rounded-xl bg-app p-2 shadow-pop ring-1 ring-line" role="search" aria-label="노트 안 찾기"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
      <div className="flex items-center gap-1">
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); stepFind(editor, e.shiftKey ? -1 : 1); } }}
          placeholder="노트에서 찾기"
          aria-label="찾을 글"
          className="h-8 min-w-0 flex-1 rounded-md border border-line bg-editor px-2 text-[13px] text-ink outline-none focus:border-accent"
        />
        <span className="w-[52px] shrink-0 text-center text-[12px] tabular-nums text-ink-2" aria-live="polite">
          {query ? (s.matches.length ? `${s.index + 1}/${s.matches.length}` : '0/0') : ''}
        </span>
        <button className={`${btn} text-[12px] font-semibold ${caseSensitive ? 'bg-surface text-ink' : ''}`} aria-pressed={caseSensitive} title="대소문자 구분" onClick={() => setCase((c) => !c)}>Aa</button>
        <button className={btn} title="이전 (Shift+Enter)" aria-label="이전 결과" disabled={!s.matches.length} onClick={() => stepFind(editor, -1)}><ChevronUp size={16} /></button>
        <button className={btn} title="다음 (Enter)" aria-label="다음 결과" disabled={!s.matches.length} onClick={() => stepFind(editor, 1)}><ChevronDown size={16} /></button>
        <button className={btn} title="닫기 (Esc)" aria-label="찾기 닫기" onClick={close}><X size={16} /></button>
      </div>
      {canReplace && (showReplace ? (
        <div className="mt-1.5 flex items-center gap-1">
          <input
            value={replace}
            onChange={(e) => setReplace(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); replaceCurrent(editor, replace); } }}
            placeholder="바꿀 글"
            aria-label="바꿀 글"
            className="h-8 min-w-0 flex-1 rounded-md border border-line bg-editor px-2 text-[13px] text-ink outline-none focus:border-accent"
          />
          <button disabled={!s.matches.length} onClick={() => replaceCurrent(editor, replace)} className="h-8 shrink-0 rounded-md px-2 text-[12px] font-medium text-ink hover:bg-surface disabled:opacity-40">바꾸기</button>
          <button disabled={!s.matches.length} onClick={() => { const n = replaceAll(editor, replace); if (n) toast(`${n}곳을 바꿨습니다.`); inputRef.current?.focus(); }} className="h-8 shrink-0 rounded-md px-2 text-[12px] font-medium text-ink hover:bg-surface disabled:opacity-40">모두 바꾸기</button>
        </div>
      ) : (
        <button onClick={() => setShowReplace(true)} className="mt-1 px-1 text-[12px] text-link hover:underline">바꾸기 열기 ({keyLabel('⌥⌘F', 'Ctrl+H')})</button>
      ))}
    </div>
  );
}

const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const fmtDate = (t?: number | null) => (t ? new Date(t).toLocaleString('ko-KR', { dateStyle: 'long', timeStyle: 'short' }) : '—');

/** 노트 크기 = 본문 JSON + 첨부 (Evernote 노트 정보의 '크기'처럼) */
export function noteSize(note: Note): { body: number; files: number } {
  const body = new Blob([JSON.stringify(note.content ?? '')]).size;
  const files = (note.resources ?? []).reduce((a, r) => a + (r.size || 0), 0);
  return { body, files };
}

export function wordCount(text: string): number {
  return (text.trim().match(/\S+/g) ?? []).length;
}

export function NoteInfoDialog({ note, notebook, tags, onClose }: { note: Note; notebook?: Notebook; tags: Tag[]; onClose(): void }) {
  const size = noteSize(note);
  const a = note.attributes;
  const rows: [string, React.ReactNode][] = [
    ['노트북', notebook ? `${notebook.stack ? `${notebook.stack} › ` : ''}${notebook.name}` : '—'],
    ['만든 날짜', fmtDate(note.created)],
    ['수정한 날짜', fmtDate(note.updated)],
    ['태그', note.tagGuids.map((g) => tags.find((t) => t.guid === g)?.name).filter(Boolean).join(', ') || '—'],
    ['글자 수', `${note.contentLength.toLocaleString('ko-KR')}자 · 단어 ${wordCount(note.contentText).toLocaleString('ko-KR')}개`],
    ['체크리스트', note.todoTotal ? `${note.todoDone ?? 0}/${note.todoTotal} 완료` : '—'],
    ['첨부', note.resources?.length ? `${note.resources.length}개 · ${fmtBytes(size.files)}` : '없음'],
    ['크기', fmtBytes(size.body + size.files)],
  ];
  if (a.author) rows.push(['작성자', a.author]);
  if (a.lastEditedBy) rows.push(['마지막으로 고친 사람', a.lastEditedBy]);
  if (a.sourceURL && /^https?:\/\//i.test(a.sourceURL)) rows.push(['원본 주소', <a key="u" href={a.sourceURL} target="_blank" rel="noreferrer noopener" className="break-all text-link hover:underline">{a.sourceURL}</a>]);
  if (a.placeName) rows.push(['장소', a.placeName]);
  if (a.editProtected) rows.push(['편집 보호', '켜짐']);
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" role="dialog" aria-label="노트 정보" onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="w-full max-w-[460px] rounded-2xl bg-app p-6 text-ink shadow-pop">
        <div className="mb-4 flex items-center gap-2">
          <Info size={19} className="text-accent" />
          <h2 className="min-w-0 flex-1 truncate text-[17px] font-semibold">노트 정보 · {note.title || '제목 없음'}</h2>
          <button autoFocus aria-label="닫기" onClick={onClose} className="rounded-md p-1 text-ink-2 hover:bg-surface"><X size={18} /></button>
        </div>
        <dl className="grid grid-cols-[120px_1fr] gap-x-3 gap-y-2 text-[13px]">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-ink-2">{k}</dt>
              <dd className="min-w-0 text-ink">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

/** 글자색·형광펜 고르기 (툴바·떠 있는 툴바 공용) */
export function ColorPalette({ editor, onDone }: { editor: Editor; onDone(): void }) {
  const cur = editor.getAttributes('textStyle').color as string | undefined;
  const hl = editor.getAttributes('highlight').color as string | undefined;
  const sw = 'flex h-6 w-6 items-center justify-center rounded-md ring-1 ring-line hover:ring-ink-2';
  return (
    <div className="w-[236px] p-2" onMouseDown={(e) => e.preventDefault()}>
      <div className="mb-1 px-0.5 text-[11px] font-semibold text-ink-3">글자색</div>
      <div className="mb-2 flex flex-wrap gap-1.5">
        {TEXT_COLORS.map((c) => (
          <button key={c.name} title={c.name} aria-label={`글자색 ${c.name}`} aria-pressed={(cur ?? null) === c.value}
            onClick={() => { if (c.value) editor.chain().focus().setColor(c.value).run(); else editor.chain().focus().unsetColor().run(); onDone(); }}
            className={`${sw} ${(cur ?? null) === c.value ? 'ring-2 ring-accent' : ''}`}>
            <span className="text-[13px] font-bold" style={{ color: c.value ?? undefined }}>A</span>
          </button>
        ))}
      </div>
      {(['파스텔', '선명'] as const).map((g) => (
        <div key={g}>
          <div className="mb-1 px-0.5 text-[11px] font-semibold text-ink-3">형광펜 · {g}</div>
          <div className="mb-2 flex flex-wrap gap-1.5">
            {HIGHLIGHTS.filter((h) => h.group === g).map((h) => (
              <button key={h.value} title={`${g} ${h.name}`} aria-label={`형광펜 ${g} ${h.name}`} aria-pressed={hl === h.value}
                onClick={() => { editor.chain().focus().setHighlight({ color: h.value }).run(); onDone(); }}
                className={`${sw} ${hl === h.value ? 'ring-2 ring-accent' : ''}`} style={{ background: h.value }} />
            ))}
          </div>
        </div>
      ))}
      <button onClick={() => { editor.chain().focus().unsetHighlight().run(); onDone(); }} className="w-full rounded-md px-2 py-1 text-left text-[12px] text-ink-2 hover:bg-surface hover:text-ink">형광펜 지우기</button>
    </div>
  );
}

/** 목록 항목 들여쓰기·내어쓰기 (체크리스트 포함) */
export function indent(editor: Editor, dir: 1 | -1): boolean {
  const type = editor.isActive('taskItem') ? 'taskItem' : 'listItem';
  return dir > 0 ? editor.chain().focus().sinkListItem(type).run() : editor.chain().focus().liftListItem(type).run();
}

/** 툴바(가로 스크롤)에 잘리지 않게 body에 띄우는 작은 팝오버 */
export function Popover({ label, trigger, children }: { label: string; trigger: ReactNode; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const w = pop.current?.offsetWidth ?? 240;
    const h = pop.current?.offsetHeight ?? 200;
    const top = r.bottom + 6 + h > window.innerHeight ? Math.max(8, r.top - 6 - h) : r.bottom + 6;
    setPos({ top, left: Math.min(Math.max(8, r.left), window.innerWidth - w - 8) });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <>
      <button ref={btn} type="button" title={label} aria-label={label} aria-expanded={open} aria-haspopup="dialog"
        onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen((o) => !o)}
        className={`flex h-7 shrink-0 items-center rounded text-ink-2 hover:bg-surface hover:text-ink ${open ? 'bg-surface text-ink' : ''}`}>
        {trigger}
      </button>
      {open && createPortal(
        <div ref={pop} role="dialog" aria-label={label} className="fixed z-[80] rounded-xl bg-app shadow-pop ring-1 ring-line" style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
          onMouseDown={(e) => e.stopPropagation()}>
          {children(() => setOpen(false))}
        </div>,
        document.body,
      )}
    </>
  );
}
