/**
 * 편집기 보조 화면: 노트 안 찾기·바꾸기 막대, 노트 정보 창, 글자색·형광펜 고르기.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/react';
import { ChevronLeft, ChevronRight, MoreHorizontal, Tag as TagIcon, X } from 'lucide-react';
import { tagChipStyle } from './tagStyle';
import type { Note, Notebook, Tag } from '../core/types';
import { clearFind, findState, holdFind, replaceAll, replaceCurrent, setFindQuery, stepFind } from './findInNote';
import { HIGHLIGHTS, TEXT_COLORS } from './formatKit';
import { keyLabel } from '../desktop/platform';

export function FindBar({ editor, canReplace, replace: wantReplace, initial, onClose, toast }: { editor: Editor; canReplace: boolean; /** 바꾸기 창으로 열기 (Ctrl+H) */ replace?: boolean; /** 검색 결과에서 왔을 때: 이 글을 바로 찾고, 포커스는 가져오지 않는다 */ initial?: string; onClose(): void; toast(m: string): void }) {
  const [query, setQuery] = useState(() => {
    if (initial) return initial;
    const { from, to, empty } = editor.state.selection;
    const sel = empty ? '' : editor.state.doc.textBetween(from, to, ' ');
    return sel.length <= 80 && !sel.includes('\n') ? sel : '';
  });
  const [replace, setReplace] = useState('');
  const [showReplace, setShowReplace] = useState(!!wantReplace && canReplace);
  const [caseSensitive, setCase] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const s = findState(editor.state);

  useEffect(() => { if (initial) return; inputRef.current?.focus(); inputRef.current?.select(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setFindQuery(editor, query, caseSensitive); }, [query, caseSensitive, editor]);
  useEffect(() => (initial ? holdFind(editor) : undefined), [editor]); // eslint-disable-line react-hooks/exhaustive-deps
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
  const btn = 'flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-surface hover:text-ink disabled:opacity-40';
  const field = 'h-10 min-w-0 rounded-lg border border-line bg-editor px-2.5 text-[14px] text-ink outline-none focus:border-accent';
  const count = query ? `${s.matches.length ? s.index + 1 : 0}/${s.matches.length}` : '';
  const findInput = (cls: string) => (
    <input
      ref={inputRef}
      value={query}
      onChange={(e) => setQuery(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); stepFind(editor, e.shiftKey ? -1 : 1); } }}
      placeholder="노트에서 찾기"
      aria-label="찾을 글"
      className={`${field} ${cls}`}
    />
  );
  const nav = (
    <>
      <button className={btn} title="이전 (Shift+Enter)" aria-label="이전 결과" disabled={!s.matches.length} onClick={() => stepFind(editor, -1)}><ChevronLeft size={17} /></button>
      <button className={btn} title="다음 (Enter)" aria-label="다음 결과" disabled={!s.matches.length} onClick={() => stepFind(editor, 1)}><ChevronRight size={17} /></button>
    </>
  );
  const closeBtn = <button className={btn} title="닫기 (Esc)" aria-label="찾기 닫기" onClick={close}><X size={15} /></button>;
  // Evernote: 평소엔 한 줄(찾기 칸 · 4/4 · ‹ › · ⋯ · ×), ⋯를 누르면 '노트에서 찾기 / 바꿀 글' 두 칸과 대소문자·바꾸기 단추가 있는 창으로 커짐
  return (
    <div className={`absolute right-6 top-[118px] z-30 max-w-[calc(100%-48px)] rounded-xl border border-line/70 bg-app shadow-pop ${showReplace ? 'w-[430px] p-4' : 'p-2'}`} role="search" aria-label="노트 안 찾기"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
      {!showReplace ? (
        <div className="flex items-center gap-1">
          {findInput('w-[200px] border-accent')}
          <span className="w-[46px] shrink-0 text-center text-[12px] tabular-nums text-ink-3" aria-live="polite">{count}</span>
          {nav}
          <button className={btn} title={canReplace ? `찾아 바꾸기 (${keyLabel('⌥⌘F', 'Ctrl+H')})` : '찾기 옵션'} aria-label="찾기 옵션" aria-expanded={false} onClick={() => setShowReplace(true)}><MoreHorizontal size={16} /></button>
          {closeBtn}
        </div>
      ) : (
        <>
          <div className="-mr-1 -mt-1 flex items-center justify-end gap-0.5">
            <button className={`${btn} bg-surface text-ink`} aria-label="찾기 옵션" aria-expanded title="한 줄로 줄이기" onClick={() => { setShowReplace(false); inputRef.current?.focus(); }}><MoreHorizontal size={16} /></button>
            {closeBtn}
          </div>
          <label className="mb-1.5 block text-[13px] font-semibold text-ink" htmlFor="sn-find-q">노트에서 찾기</label>
          {findInput('w-full')}
          {canReplace && (
            <>
              <label className="mb-1.5 mt-3.5 block text-[13px] font-semibold text-ink" htmlFor="sn-find-r">바꿀 글</label>
              <input
                id="sn-find-r"
                value={replace}
                onChange={(e) => setReplace(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); replaceCurrent(editor, replace); } }}
                aria-label="바꿀 글"
                className={`${field} w-full`}
              />
            </>
          )}
          <label className="mt-2.5 flex items-center gap-2 text-[13px] text-ink-2">
            <input type="checkbox" checked={caseSensitive} onChange={(e) => setCase(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--accent)]" /> 대소문자 구분
            <span className="ml-auto tabular-nums text-ink-3" aria-live="polite">{count}</span>
          </label>
          <div className="mt-3 flex items-center gap-2">
            {canReplace && (
              <>
                <button disabled={!s.matches.length} onClick={() => replaceCurrent(editor, replace)} className="h-8 shrink-0 rounded-lg bg-primary px-3 text-[13px] font-semibold text-on-primary disabled:opacity-40">바꾸기</button>
                <button disabled={!s.matches.length} onClick={() => { const n = replaceAll(editor, replace); if (n) toast(`${n}곳을 바꿨습니다.`); inputRef.current?.focus(); }} className="h-8 shrink-0 rounded-lg bg-primary px-3 text-[13px] font-semibold text-on-primary disabled:opacity-40">모두 바꾸기</button>
              </>
            )}
            <span className="ml-auto flex">{nav}</span>
          </div>
        </>
      )}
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

const toLocalInput = (t: number) => {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

export type NoteInfoPatch = { title?: string; created?: number; author?: string; sourceURL?: string };

/** 노트 정보 — Evernote처럼 제목·만든 날짜·작성자·원본 주소를 여기서 고칠 수 있다 */
export function NoteInfoDialog({ note, title: curTitle, notebook, tags, readOnly, onSave, onHistory, onClose }: {
  note: Note; title?: string; notebook?: Notebook; tags: Tag[]; readOnly?: boolean;
  onSave?(p: NoteInfoPatch): Promise<void> | void; onHistory?(): void; onClose(): void;
}) {
  const size = noteSize(note);
  const a = note.attributes;
  const init = { title: curTitle ?? note.title, created: toLocalInput(note.created), author: a.author ?? '', url: a.sourceURL ?? '' };
  const [f, setF] = useState(init);
  const changed = f.title !== init.title || f.created !== init.created || f.author !== init.author || f.url !== init.url;
  const urlOk = !f.url.trim() || /^https?:\/\//i.test(f.url.trim());
  const input = 'h-10 w-full rounded-lg border border-line bg-transparent px-3 text-[14px] font-semibold text-ink outline-none placeholder:font-normal placeholder:text-ink-3 focus:border-accent disabled:opacity-60';
  const save = async () => {
    if (!onSave || !changed || !urlOk) return;
    const p: NoteInfoPatch = {};
    if (f.title !== init.title) p.title = f.title;
    if (f.created !== init.created) { const t = new Date(f.created).getTime(); if (Number.isFinite(t)) p.created = t; }
    if (f.author !== init.author) p.author = f.author;
    if (f.url !== init.url) p.sourceURL = f.url;
    await onSave(p);
    onClose();
  };
  const ro = readOnly || !onSave;
  // 포커스가 창 밖(편집기 제목 등)에 있어도 Esc로 닫히게
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    (formRef.current?.querySelector<HTMLElement>('input:not([disabled])') ?? formRef.current?.querySelector<HTMLElement>('button'))?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeRef.current(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const rows: [string, React.ReactNode][] = [
    ['제목', <input key="t" value={f.title} disabled={ro} onChange={(e) => setF({ ...f, title: e.target.value })} aria-label="제목" placeholder="제목 없음" className={input} />],
    ['위치', notebook ? `${notebook.stack ? `${notebook.stack} › ` : ''}${notebook.name}` : '—'],
    ['태그', (() => { const ts = note.tagGuids.map((g) => tags.find((t) => t.guid === g)).filter((t): t is Tag => !!t); return ts.length ? <span key="tg" className="flex flex-wrap gap-1.5">{ts.map((t) => <span key={t.guid} className="inline-flex items-center gap-1 rounded-md bg-surface px-1.5 py-0.5 text-[13px] font-medium" style={tagChipStyle(t)}><TagIcon size={12} />{t.name}</span>)}</span> : <span className="font-normal text-ink-3">태그 없음</span>; })()],
    ['만든 날짜', <input key="c" type="datetime-local" value={f.created} disabled={ro} onChange={(e) => setF({ ...f, created: e.target.value })} aria-label="만든 날짜" className={input} />],
    ['수정한 날짜', fmtDate(note.updated)],
    ['작성자', <input key="a" value={f.author} disabled={ro} onChange={(e) => setF({ ...f, author: e.target.value })} aria-label="작성자" placeholder="작성자" className={input} />],
    ['주소', <input key="u" value={f.url} disabled={ro} onChange={(e) => setF({ ...f, url: e.target.value })} aria-label="원본 주소" placeholder="주소 넣기…" className={`${input} ${urlOk ? '' : 'border-danger'}`} />],
    ['크기', `${fmtBytes(size.body + size.files)} · 단어 ${wordCount(note.contentText).toLocaleString('ko-KR')}개 · ${note.contentLength.toLocaleString('ko-KR')}자`],
  ];
  if (a.lastEditedBy) rows.push(['마지막으로 고친 사람', a.lastEditedBy]);
  if (a.placeName) rows.push(['장소', a.placeName]);
  if (a.editProtected) rows.push(['편집 보호', '켜짐']);
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center sn-backdrop p-4 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label="노트 정보" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form ref={formRef} className="w-full max-w-[640px] rounded-2xl border border-line bg-app px-6 pb-6 pt-4 text-ink shadow-modal" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="mb-3 flex items-center gap-2">
          <h2 className="min-w-0 flex-1 truncate text-[16px] font-semibold">노트 정보</h2>
          <button type="button" aria-label="닫기" onClick={onClose} className="rounded-md p-1 text-ink-2 hover:bg-surface"><X size={18} /></button>
        </div>
        <dl className="grid grid-cols-[137px_410px] items-center gap-x-4 gap-y-3 text-[14px]">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-right text-ink-2">{k}</dt>
              <dd className="flex min-h-10 min-w-0 items-center font-semibold text-ink">{v}</dd>
            </div>
          ))}
        </dl>
        {onHistory && <button type="button" onClick={() => { onClose(); onHistory(); }} className="mt-4 pl-[153px] text-[16px] font-medium text-link hover:underline">노트 기록 보기</button>}
        <div className="mt-8 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-10 min-w-24 rounded-lg border border-line px-4 text-[14px] font-semibold hover:bg-surface">{ro ? '닫기' : '취소'}</button>
          {!ro && <button type="submit" disabled={!changed || !urlOk} className="h-10 min-w-24 rounded-lg bg-primary px-4 text-[14px] font-semibold text-on-primary disabled:bg-surface disabled:text-ink-3">저장</button>}
        </div>
      </form>
    </div>
  );
}

/** 글자색·형광펜 고르기 (툴바·떠 있는 툴바 공용) */
export function ColorPalette({ editor, onDone, groups = 'both', only }: { editor: Editor; onDone(): void; groups?: 'both' | 'pastel' | 'bright'; /** 툴바의 글자색 단추·형광펜 단추가 따로 연다 */ only?: 'color' | 'highlight' }) {
  const cur = editor.getAttributes('textStyle').color as string | undefined;
  const hl = editor.getAttributes('highlight').color as string | undefined;
  const sw = 'flex h-6 w-6 items-center justify-center rounded-md ring-1 ring-line hover:ring-ink-2';
  if (only === 'highlight') {
    // Evernote: 둥근 견본 6개 한 줄 (지름 20, 간격 8), 지금 값은 흰 고리
    const list = HIGHLIGHTS.filter((h) => h.group === (groups === 'bright' ? '선명' : '파스텔'));
    return (
      <div className="flex items-center gap-2 p-2.5" onMouseDown={(e) => e.preventDefault()}>
        {list.map((h) => (
          <button key={h.value} title={h.name} aria-label={`형광펜 ${h.name}`} aria-pressed={hl === h.value}
            onClick={() => { if (hl === h.value) editor.chain().focus().unsetHighlight().run(); else editor.chain().focus().setHighlight({ color: h.value }).run(); onDone(); }}
            className={`h-5 w-5 rounded-full ${hl === h.value ? 'ring-2 ring-ink ring-offset-2 ring-offset-editor' : ''}`} style={{ background: h.value }} />
        ))}
        <button onClick={() => { editor.chain().focus().unsetHighlight().run(); onDone(); }} title="형광펜 지우기" aria-label="형광펜 지우기" className="ml-1 flex h-5 w-5 items-center justify-center rounded-full text-ink-2 ring-1 ring-line hover:text-ink">∅</button>
      </div>
    );
  }
  if (only === 'color') {
    // Evernote: 2줄 × 8칸 (첫 칸 자동)
    return (
      <div className="w-[236px] p-2.5" onMouseDown={(e) => e.preventDefault()}>
        <div className="grid grid-cols-8 gap-1.5">
          <button title="자동" aria-label="글자색 자동" aria-pressed={!cur} onClick={() => { editor.chain().focus().unsetColor().run(); onDone(); }}
            className={`sn-auto-color h-[22px] w-[22px] rounded-full ${!cur ? 'ring-2 ring-accent ring-offset-2 ring-offset-editor' : ''}`} />
          {TEXT_COLORS.filter((c) => c.value).slice(0, 15).map((c) => (
            <button key={c.name} title={c.name} aria-label={`글자색 ${c.name}`} aria-pressed={cur === c.value}
              onClick={() => { editor.chain().focus().setColor(c.value!).run(); onDone(); }}
              className={`h-[22px] w-[22px] rounded-full ${cur === c.value ? 'ring-2 ring-accent ring-offset-2 ring-offset-editor' : ''}`} style={{ background: c.value! }} />
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="w-[236px] p-2" onMouseDown={(e) => e.preventDefault()}>
      <div className="mb-1 px-0.5 text-[11px] font-semibold text-ink-3">글자색</div>
      <button onClick={() => { editor.chain().focus().unsetColor().run(); onDone(); }} aria-pressed={!cur}
        className={`mb-1.5 flex h-7 w-full items-center justify-center gap-1.5 rounded-md text-[12px] font-medium ring-1 ${!cur ? 'text-primary ring-primary' : 'text-ink-2 ring-line hover:text-ink'}`}>◐ 자동</button>
      <div className="mb-2 grid grid-cols-7 gap-1.5">
        {TEXT_COLORS.filter((c) => c.value).map((c) => (
          <button key={c.name} title={c.name} aria-label={`글자색 ${c.name}`} aria-pressed={(cur ?? null) === c.value}
            onClick={() => { if (c.value) editor.chain().focus().setColor(c.value).run(); else editor.chain().focus().unsetColor().run(); onDone(); }}
            className={`${sw} ${(cur ?? null) === c.value ? 'ring-2 ring-accent' : ''}`}>
            <span className="text-[13px] font-bold" style={{ color: c.value ?? undefined }}>A</span>
          </button>
        ))}
      </div>
      {(groups === 'pastel' ? (['파스텔'] as const) : groups === 'bright' ? (['선명'] as const) : (['파스텔', '선명'] as const)).map((g) => (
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

/** 노트북 고르기 창 (노트 이동·다른 노트북에 복사) */
export function NotebookPickDialog({ title, notebooks, current, confirmText, onPick, onClose }: {
  title: string; notebooks: Notebook[]; current?: string; confirmText: string; onPick(guid: string): void; onClose(): void;
}) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const list = notebooks
    .filter((n) => !q.trim() || `${n.stack ?? ''} ${n.name}`.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase()))
    .sort((a, b) => `${a.stack ?? ''}\u0000${a.name}`.localeCompare(`${b.stack ?? ''}\u0000${b.name}`));
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center sn-backdrop p-4 backdrop-blur-[2px]" role="dialog" aria-label={title} onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="flex max-h-[80vh] w-full max-w-[440px] flex-col rounded-2xl bg-app p-5 text-ink shadow-pop">
        <div className="mb-3 flex items-center gap-2">
          <h2 className="min-w-0 flex-1 truncate text-[17px] font-semibold">{title}</h2>
          <button type="button" aria-label="닫기" onClick={onClose} className="rounded-md p-1 text-ink-2 hover:bg-surface"><X size={18} /></button>
        </div>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="노트북 찾기…" aria-label="노트북 찾기"
          className="mb-2 h-9 rounded-md border border-line bg-editor px-3 text-[13px] text-ink outline-none focus:border-accent" />
        <div className="min-h-0 flex-1 overflow-y-auto" role="listbox" aria-label="노트북">
          {list.map((n) => (
            <button key={n.guid} role="option" aria-selected={sel === n.guid} disabled={n.guid === current} onClick={() => setSel(n.guid)} onDoubleClick={() => n.guid !== current && onPick(n.guid)}
              className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-[14px] disabled:opacity-50 ${sel === n.guid ? 'bg-surface text-primary' : 'hover:bg-surface'}`}>
              <span className="min-w-0 flex-1 truncate">{n.stack ? <span className="text-ink-3">{n.stack} › </span> : null}{n.name}</span>
              {n.guid === current && <span className="text-[12px] text-ink-3">지금 위치</span>}
            </button>
          ))}
          {list.length === 0 && <div className="px-3 py-2 text-[13px] text-ink-3">맞는 노트북이 없어요.</div>}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-9 rounded-full border border-line px-4 text-[13px] font-medium hover:bg-surface">취소</button>
          <button type="button" disabled={!sel} onClick={() => sel && onPick(sel)} className="h-9 rounded-full bg-primary px-4 text-[13px] font-semibold text-on-primary disabled:opacity-40">{confirmText}</button>
        </div>
      </div>
    </div>
  );
}
