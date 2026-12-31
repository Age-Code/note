import { safeDoc } from '../core/safeDoc';
import { isRealEdit } from '../core/realEdit';
import { TitleArea } from './TitleArea';
import { useEditor, EditorContent, type Editor as TEditor } from '@tiptap/react';
import { tagChipStyle } from './tagStyle';
import { isDesktop, keyLabel } from '../desktop/platform';
import { BubbleMenu } from '@tiptap/react/menus';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { TableKit } from '@tiptap/extension-table';
import { DiaryBar } from './diary/DiaryBar';
import { clearDiary, convertToDiary } from '../db/diary';
import { isDiary, noteTitle } from '../core/diary';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Bold, ChevronDown, ChevronRight, Code, Italic, Link as LinkIcon, Redo2, Share2, Strikethrough, Tag as TagIcon, Underline as UnderlineIcon, Undo2, Users, X,
} from 'lucide-react';
import { db } from '../db/db';
import { repo } from '../db/repo';
import type { Note } from '../core/types';
import { useDialogs, useSafe } from './dialogs';
import { RelatedNotes } from './SemanticNotes';
import { useAppSettings } from './settingsStore';
import { PeerAvatars, usePresence } from './presence';
import { headingsOf, type Heading as TocHeading } from './editorKit';
import { linkPreviewApi } from '../db/server';
import { Menu } from './Menu';
import { filterSlash, slashQuery, type SlashItem } from './slash';
import { relTime } from './view';
import { toMarkdown } from '../core/markdown';
import { AttachmentNode, FileDrop, ImageNode, insertFiles, insertSketch } from './fileNodes';
import { linkToCard } from './editorExtras';
import { localFileSource, type FileSource } from './fileSource';
import { fileApi, getSession } from '../db/server';
import { noteInternalUrl, noteWebUrl } from './noteLink';
import { TableBar } from './TableBar';
import { exportNotesToEnex, saveText } from '../db/enexIO';
import { HistoryDialog } from './HistoryDialog';
import { NoteTasks } from './planner/NoteTasks';
import { BodyTaskPortals, createTaskSlots } from './planner/BodyTask';
import { ReminderButton } from './planner/ReminderButton';
import { nextHour, usePlanner } from './planner/Planner';
import { TemplatePicker } from './templates/TemplatePicker';
import { NotebookPen, LayoutTemplate, MessageSquare, MessageSquarePlus, Sparkles } from 'lucide-react';
import { CommentsPanel, selectedQuote, useComments } from './CommentsPanel';
import { useAi } from './ai/AiContext';
import { AiEditPanel } from './ai/AiEditPanel';
import { RecorderBar, canRecord } from './ai/Recorder';
import { onNoteIntent, takeNoteIntent, type NoteIntent } from './noteIntent';
import { onNoteFind, takeNoteFind } from './noteFind';
import { findTarget } from '../core/search';
import type { AiAction } from '../core/ai';
import { encryptSelection, insertMath, insertToggle, richExtensions, type NoteRef, type Person, type RichOptions } from './editorKit';
import { noteLinkGuids } from '../core/content';
import { personLabel } from '../core/comments';
import { startsWithSource } from '../core/clip';
import type { PMNode } from '../core/enex';
import { commentApi, mentionApi } from '../db/server';
import { ReactionButton, useQuoteReactions } from './reactions';
import { Link2, Lock, PanelTop } from 'lucide-react';
import { printNote } from './printNote';
import { NOTE_CMD } from '../desktop/menu';
import { FindInNote } from './findInNote';
import { ColorPalette, FindBar, NoteInfoDialog, NotebookPickDialog, Popover } from './NoteTools';
import { Eraser, Highlighter, Search, ShieldCheck, Subscript as SubIcon, Superscript as SupIcon } from 'lucide-react';
import { isMac } from '../desktop/platform';
import { noteLayout, useNoteLayout } from './noteLayout';
import { ChevronsLeft, ChevronsRight, Maximize2, Minimize2 } from 'lucide-react';
import { AudioLines, CalendarDays, CircleCheck, Copy, CopyPlus, ExternalLink, FileDown, FolderInput, History, Info, List, ListChecks, ListCollapse, ListOrdered, Mail, Pin, Printer, Star } from 'lucide-react';
import { NoteActionsButton } from './NoteActions';
import { pinToHome } from './home/pinToHome';
import { AiMenu, FontMenu, HeadingMenu, InsertMenu, MoreFormatMenu, SizeMenu, hasDetailsNode, setAllDetails } from './EditorToolbar';
import { dateLabel, parseDateWord } from '../core/dateWords';

/** 내 노트의 첨부: 이 기기 → (로그인했으면) 서버 */
export const myFiles = localFileSource(() => (getSession() ? fileApi : null));

export const download = (name: string, text: string, type = 'text/markdown;charset=utf-8') => saveText(name, text, type);

/** 빈 줄에 보이는 안내 (노트 › 슬래시 명령어 › 인라인 힌트 표시·숨기기, html data-slash-hint) */
const SLASH_HINT = '요소를 삽입하려면 "/"를 누르세요';

/** 노트 본문 에디터 확장 (내 노트·공유 노트·링크 페이지가 같은 모양으로 그린다) */
export function noteExtensions(placeholder: string | ((p: { editor: { isEmpty: boolean } }) => string), files: { source: FileSource | null; onError(message: string): void; ai?: boolean } = { source: null, onError: () => {} }, rich: RichOptions = {}) {
  return [
    StarterKit.configure({ link: { openOnClick: false, autolink: true, protocols: ['note-app'] } }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Placeholder.configure({ placeholder }),
    TableKit.configure({ table: { resizable: false, renderWrapper: true, cellMinWidth: 72 } }),
    ImageNode.configure(files),
    AttachmentNode.configure(files),
    FileDrop.configure(files),
    ...richExtensions(rich),
  ];
}

/** 내 노트에서 제목으로 노트 찾기 ([[ 노트 링크) */
export async function findMyNotes(query: string, except?: string): Promise<NoteRef[]> {
  const q = query.trim().toLowerCase();
  const [notes, nbs] = await Promise.all([db.notes.filter((n) => n.active && n.guid !== except && (!q || (n.title || '').toLowerCase().includes(q))).toArray(), db.notebooks.toArray()]);
  const nbName = new Map(nbs.map((b) => [b.guid, b.name]));
  return notes
    .sort((a, b) => Number((b.title || '').toLowerCase().startsWith(q)) - Number((a.title || '').toLowerCase().startsWith(q)) || b.updated - a.updated)
    .slice(0, 8)
    .map((n) => ({ guid: n.guid, title: noteTitle(n), hint: nbName.get(n.notebookGuid) }));
}

/** 노트를 볼 수 있는 사람 중 @ 뒤 글과 맞는 사람 (나는 빼고) */
export function peopleFinder(owner: () => string | null, guid: string, me: () => string | null) {
  let cache: { at: number; list: Person[] } | null = null;
  return async (query: string): Promise<Person[]> => {
    const o = owner();
    if (!o) return [];
    if (!cache || Date.now() - cache.at > 5_000) {
      const list = await mentionApi.people(o, guid).catch(() => []);
      const myEmail = me();
      cache = { at: Date.now(), list: list.filter((p) => p.email !== myEmail).map((p) => ({ email: p.email, label: personLabel(p.email), hint: p.role === 'owner' ? `${p.email} · 주인` : p.email })) };
    }
    const q = query.trim().toLowerCase();
    return cache.list.filter((p) => !q || p.email.toLowerCase().includes(q));
  };
}

/** 멘션을 넣은 뒤 알림 보내기 */
export function notifyMention(owner: string | null, guid: string, p: Person, toast: (m: string) => void) {
  if (!owner) return;
  mentionApi.mention(owner, guid, p.email).then(
    (r) => toast(r.notified ? `${p.label} 님에게 알림 메일을 보냈습니다` : `${p.label} 님을 언급했습니다 (메일 서버가 없어 알림은 보내지 않았습니다)`),
    (e) => toast(String(e?.message ?? e)),
  );
}

/** 이 노트를 가리키는 다른 노트들 (백링크) */
export function Backlinks({ guid, onOpen }: { guid: string; onOpen(guid: string): void }) {
  const list = useLiveQuery(() => db.notes.filter((n) => n.active && n.guid !== guid && noteLinkGuids(n.content).includes(guid)).toArray(), [guid]) ?? [];
  if (!list.length) return null;
  return (
    <section className="mt-10 border-t border-line pt-3" aria-label="이 노트를 가리키는 노트">
      <div className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-ink-2"><Link2 size={14} /> 이 노트를 가리키는 노트 {list.length}</div>
      <div className="flex flex-wrap gap-1.5">
        {list.sort((a, b) => b.updated - a.updated).map((n) => (
          <button key={n.guid} onClick={() => onOpen(n.guid)} className="max-w-[260px] truncate rounded-full border border-line px-3 py-1 text-[13px] text-ink hover:bg-surface">
            {noteTitle(n)}
          </button>
        ))}
      </div>
    </section>
  );
}

/** 노트 링크를 클립보드에 (다른 노트에 붙여 넣으면 링크 칩이 된다) */
/** 내부 링크 복사 (데스크톱): 다른 앱에는 note-app:// 주소, 노트에 붙이면 노트 링크 */
export async function copyInternalLink(guid: string, title: string) {
  const t = title || '제목 없음';
  const url = noteInternalUrl(guid);
  const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const html = `<a data-note-link="" data-guid="${esc(guid)}" data-title="${esc(t)}" href="${esc(url)}">${esc(t)}</a>`;
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([url], { type: 'text/plain' }) })]);
  } else await navigator.clipboard.writeText(url);
}

export async function copyNoteLink(guid: string, title: string) {
  const t = title || '제목 없음';
  const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const html = `<a data-note-link="" data-guid="${esc(guid)}" data-title="${esc(t)}">${esc(t)}</a>`;
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([`[[${t}]]`], { type: 'text/plain' }) })]);
  } else await navigator.clipboard.writeText(`[[${t}]]`);
}

/** 파일 고르기 창을 열어 고른 파일을 넣는다 */
export function pickFiles(onPick: (files: File[]) => void, accept?: string, onCancel?: () => void) {
  const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true });
  if (accept) input.accept = accept;
  input.onchange = () => { const fs = [...(input.files ?? [])]; if (fs.length) onPick(fs); else onCancel?.(); };
  input.addEventListener('cancel', () => onCancel?.());
  input.click();
}

export interface ShareHook {
  /** 공유 창 열기 */
  open(guid: string): void;
  /** 이 노트가 공유 중인지 (사람이나 링크) */
  isShared(guid: string): boolean;
  /** 메일로 보내기 창 열기 (서버에 메일 서버가 있을 때만) */
  mail?(guid: string): void;
}

/** 데스크톱 앱에서만: 노트를 새 탭·새 창으로 */
export interface DesktopHook {
  openInNewTab?(guid: string): void;
  openInWindow?(guid: string): void;
}

const START_PROMPTS = [
  { icon: '💬', label: 'AI 비서에게 묻기', text: '' },
  { icon: '🤔', label: '계획 세우기', text: '다음 일을 위한 단계별 계획을 세워 줘: ' },
  { icon: '🌐', label: '주제 조사', text: '이 주제를 조사해서 핵심을 정리해 줘: ' },
  { icon: '📋', label: '회의 준비', text: '다가오는 회의를 준비할 안건과 질문을 정리해 줘: ' },
  { icon: '☀️', label: '하루 브리핑', text: '오늘 할 일과 일정을 바탕으로 하루 브리핑을 써 줘.' },
  { icon: '✨', label: '다른 AI 프롬프트', text: '' },
];

export function NoteEditor({ guid, focusTitle, onClosed, share, desktop }: { guid: string; focusTitle: boolean; onClosed(): void; share?: ShareHook; desktop?: DesktopHook }) {
  const note = useLiveQuery(() => db.notes.get(guid), [guid]);
  // useLiveQuery는 guid가 바뀐 직후 이전 노트를 잠깐 돌려준다 — 그 값으로 에디터를 만들면 내용이 섞인다.
  if (note === undefined || note.guid !== guid) return <Empty />;
  return <EditorInner key={guid} note={note} focusTitle={focusTitle} onClosed={onClosed} share={share} desktop={desktop} />;
}

export function Empty({ onNewNote }: { onNewNote?: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 text-[14px] text-ink-3">
      <img src="/logo.svg" alt="" className="h-12 w-12 opacity-80" />
      <span>노트를 고르거나 새 노트를 만드세요</span>
      {onNewNote && <button onClick={onNewNote} className="h-9 rounded-full border border-line px-4 text-[13px] font-medium text-ink hover:bg-surface">새 노트 ({keyLabel('⌥N', 'Alt+N')})</button>}
    </div>
  );
}

type SaveState = 'saved' | 'saving';

function EditorInner({ note, focusTitle, onClosed, share, desktop }: { note: Note; focusTitle: boolean; onClosed(): void; share?: ShareHook; desktop?: DesktopHook }) {
  const notebooks = useLiveQuery(() => db.notebooks.orderBy('name').toArray(), []) ?? [];
  const tags = useLiveQuery(() => db.tags.toArray(), []) ?? [];
  const shortcuts = useLiveQuery(() => repo.getShortcuts(), []) ?? [];
  const { prompt, confirm, toast } = useDialogs();
  const safe = useSafe();
  const [save, setSave] = useState<SaveState>('saved');
  const [title, setTitle] = useState(note.title);
  const readOnly = !note.active;
  const [history, setHistory] = useState(false);
  // 편집 보호: 켜진 노트는 읽기 전용으로 열고, '편집하기'를 누른 동안만 고친다
  const [unlocked, setUnlocked] = useState(false);
  const locked = !!note.attributes.editProtected && !unlocked;
  const canEdit = !readOnly && !locked;
  const [find, setFind] = useState<null | { replace: boolean; key: number; /** 검색 결과에서 왔을 때 찾아갈 글 */ initial?: string }>(null);
  const [info, setInfo] = useState(false);
  const [pickNb, setPickNb] = useState<null | 'move' | 'copy'>(null);
  const tagInputRef = useRef<HTMLInputElement>(null);
  const [tplPick, setTplPick] = useState<null | 'apply' | 'save'>(null);
  // AI 편집 창 (명세 ② §9) · 녹음
  const ai = useAi();
  const settings = useAppSettings();
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [aiPanel, setAiPanel] = useState<null | { start?: AiAction; key: number }>(null);
  const openAi = (start?: AiAction) => { void flush(); setComments(null); setAiPanel({ start, key: Date.now() }); };
  // 댓글 — 서버에 올라간 내 노트 (로그인했을 때)
  const me = getSession()?.user.id ?? null;
  const [comments, setComments] = useState<null | { text: string | null; key: number }>(null);
  const cm = useComments(me, note.guid, !!me && note.usn > 0, { mine: true, live: !!comments || !!share?.isShared(note.guid) });
  // 이모지 반응 (본문 글에) — 댓글과 같은 서버 목록
  const react = async (emoji: string, quote: string | null) => {
    if (!me) return;
    if (note.usn === 0) { toast('이 노트가 서버에 올라간 뒤에 반응을 달 수 있습니다. 동기화를 기다려 주세요.'); return; }
    if (!quote) { toast('반응을 달 글을 먼저 골라 주세요.'); return; }
    try { await commentApi.react(me, note.guid, emoji, { quote }); await cm.reload(); } catch (e) { toast(e instanceof Error ? e.message : String(e)); }
  };
  const aiRef = useRef({ enabled: false, open: openAi });
  aiRef.current = { enabled: ai.on.edit && !readOnly, open: openAi };
  const [recording, setRecording] = useState(false);
  // 서식 툴바는 노트 안을 누르거나 포커스가 들어왔을 때만 (Evernote처럼 밖을 누르면 접힌다)
  const rootRef = useRef<HTMLDivElement>(null);
  const lay = useNoteLayout();
  useEffect(() => () => noteLayout.setExpanded(false), []);
  useEffect(() => {
    if (!lay.expanded) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role=dialog]')) noteLayout.setExpanded(false); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [lay.expanded]);
  const [tbActive, setTbActive] = useState(focusTitle);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || rootRef.current?.contains(t)) return;
      if (t.closest('[role=dialog],[role=menu],[role=listbox],[role=alertdialog],.tippy-box')) return;
      setTbActive(false);
    };
    document.addEventListener('pointerdown', down);
    return () => document.removeEventListener('pointerdown', down);
  }, []);

  const timers = useRef<{ content?: number; title?: number }>({});
  const pending = useRef<{ content?: unknown; title?: string }>({});
  const flush = () => {
    const p = pending.current;
    pending.current = {};
    clearTimeout(timers.current.content);
    clearTimeout(timers.current.title);
    const jobs: Promise<unknown>[] = [];
    if (p.content !== undefined) jobs.push(repo.updateNoteContent(note.guid, p.content));
    if (p.title !== undefined) jobs.push(repo.updateNoteTitle(note.guid, p.title));
    const all = Promise.all(jobs);
    if (jobs.length) all.then(() => setSave('saved'), (e) => toast(String(e?.message ?? e)));
    return all.catch(() => undefined);
  };
  useEffect(() => () => void flush(), []); // 노트를 떠날 때 저장
  useEffect(() => {
    const onHide = () => void flush();
    // 새로 고침(Ctrl+R) 전에 앱이 저장을 기다린다: detail 배열에 저장 약속을 넣어 준다
    const onFlush = (e: Event) => { (e as CustomEvent<Promise<unknown>[]>).detail?.push(flush()); };
    window.addEventListener('beforeunload', onHide);
    window.addEventListener('sn:flush', onFlush);
    return () => { window.removeEventListener('beforeunload', onHide); window.removeEventListener('sn:flush', onFlush); };
  }, []);

  const schedule = (kind: 'content' | 'title', value: unknown) => {
    setSave('saving');
    (pending.current as Record<string, unknown>)[kind] = value;
    clearTimeout(timers.current[kind]);
    timers.current[kind] = window.setTimeout(flush, 400);
  };

  // 노트 속 작업·일정 (툴바 '작업 추가'·'일정 추가', /작업 · /일정)
  const planner = usePlanner();
  const [taskFocus, setTaskFocus] = useState(0);
  // Evernote: Task 단추 = 커서가 있는 줄을 작업 줄로 (빈 줄이면 그 자리에서 제목 입력)
  const addTask = () => {
    const ed = editorRef.current;
    if (!ed || !ed.isEditable) { setTaskFocus((n) => n + 1); return; }
    void (async () => {
      const { $from } = ed.state.selection;
      const para = $from.parent;
      const plain = para.isTextblock && (para.type.name === 'paragraph' || para.type.name === 'heading');
      const text = plain ? para.textContent.trim() : '';
      const t = await safe(() => repo.createTask({ title: text.slice(0, 255), noteGuid: note.guid }));
      if (!t || ed.isDestroyed) return;
      const node = { type: 'noteTask', attrs: { guid: t.guid, title: t.title } };
      if (plain && $from.depth >= 1) {
        const from = $from.before();
        ed.chain().focus().insertContentAt({ from, to: from + para.nodeSize }, node).run();
      } else {
        ed.chain().focus().insertContent(node).run();
      }
    })();
  };
  const addEvent = () => { void flush(); planner?.newEvent({ start: nextHour(), noteGuid: note.guid, title: title || '' }); };

  // 노트 링크·멘션·수식 (명세 ② 노트 링크, @멘션)
  const openNoteRef = useRef<(g: string) => void>(() => {});
  openNoteRef.current = async (g: string) => {
    const n = await db.notes.get(g);
    if (!n) return toast('그 노트를 찾지 못했습니다. 영구 삭제됐거나 아직 동기화되지 않았습니다.');
    void flush();
    if (planner) planner.openNote(g);
  };
  const usnRef = useRef(note.usn);
  usnRef.current = note.usn;
  const people = useMemo(() => peopleFinder(() => (getSession() && usnRef.current > 0 ? getSession()!.user.id : null), note.guid, () => getSession()?.user.email ?? null), [note.guid]);
  const taskSlots = useMemo(createTaskSlots, []);
  const rich = useMemo<RichOptions>(() => ({
    renderTask: taskSlots.render,
    findNotes: (q) => findMyNotes(q, note.guid),
    openNote: (g) => openNoteRef.current(g),
    get findPeople() { return settingsRef.current.editor.mention !== false ? people : undefined; },
    get peopleEmpty() {
      return !getSession() ? '로그인하고 노트를 공유하면 @로 그 사람을 언급할 수 있습니다' : usnRef.current > 0 ? '이 노트를 공유한 사람이 없습니다. 공유하면 @로 언급하고 알릴 수 있습니다' : '동기화된 뒤에 @로 언급할 수 있습니다';
    },
    onMention: (p) => notifyMention(getSession()?.user.id ?? null, note.guid, p, toast),
    get inlineCalc() { return settingsRef.current.editor.inlineCalc; },
    get emoji() { return settingsRef.current.editor.emoji; },
    findTags: async (q) => (settingsRef.current.editor.hashTags ? (await db.tags.toArray()).map((t) => t.name).filter((n) => n.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.length - b.length) : []),
    get addTag() {
      return settingsRef.current.editor.hashTags ? (name: string) => void repo.addTagToNote(note.guid, name).then(() => toast(`태그 '${name}'을(를) 붙였습니다.`), (e) => toast(e instanceof Error ? e.message : String(e))) : undefined;
    },
    linkPreview: getSession() ? (url) => linkPreviewApi(url) : undefined,
    editMath: (latex, block) => prompt({ title: block ? '수식 블록 (LaTeX)' : '수식 (LaTeX)', label: '예: x^2 + y^2 = r^2, \\frac{a}{b}, \\sqrt{x} · 비우면 지웁니다', initial: latex }),
  }), [note.guid, people]);

  // 슬래시 메뉴 상태
  const [slash, setSlash] = useState<{ query: string; top: number; left: number } | null>(null);
  const [slashIdx, setSlashIdx] = useState(0);
  const slashRef = useRef({ slash, slashIdx, items: [] as SlashItem[] });
  const items = useMemo(() => (slash ? filterSlash(slash.query) : []), [slash]);
  slashRef.current = { slash, slashIdx, items };

  /** 사진·파일 카드가 골라져 있으면 그것을 덮어쓰지 않고 바로 뒤에 넣는다 */
  const insertPos = (ed: TEditor) => ('node' in ed.state.selection ? ed.state.selection.to : undefined);
  const attach = (ed: TEditor | null, accept?: string, onCancel?: () => void) => ed && pickFiles((fs) => void insertFiles(ed, fs, myFiles, (m) => toast(m), insertPos(ed)), accept, onCancel);

  const runSlash = (ed: TEditor, item: SlashItem) => {
    const q = slashQuery(ed);
    if (q) ed.chain().focus().deleteRange({ from: q.from, to: q.to }).run();
    item.run(ed, { pickFiles: (accept) => attach(ed, accept), addTask, addEvent, math: (block) => void insertMath(ed, block, rich), sketch: () => void insertSketch(ed, myFiles, (m) => toast(m)), linkCard: () => void addLinkCard(ed), link: () => void setLink(), record: () => setRecording(true), newLinkedNote: () => void newLinkedNote(ed), dateMention: () => void dateMention(ed) });
    setSlash(null);
  };

  // 편집기가 지금 보여 주는 저장본. 진짜로 고치면 null. 편집기가 모양만 다듬은 것과 저장본의 차이로 본문을 다시 넣으면 커서가 튄다
  const shown = useRef<string | null>(JSON.stringify(note.content));
  const editor = useEditor({
    extensions: [...noteExtensions(({ editor: ed }) => (ed.isEmpty ? '내용을 입력하거나, 파일을 끌어 놓거나, 템플릿으로 시작하세요' : SLASH_HINT), { source: myFiles, onError: (m) => toast(m), ai: true }, rich), FindInNote],
    content: safeDoc(note.content) as object,
    shouldRerenderOnTransaction: true,
    editable: canEdit,
    editorProps: {
      attributes: { class: 'sn-prose', 'aria-label': '노트 본문' },
      handleKeyDown: (_view, ev) => {
        // AI 편집 열기: ⌥A / Alt+A (명세 ② §4 AI Assistant 단축키)
        if (ev.altKey && !ev.metaKey && !ev.ctrlKey && ev.code === 'KeyA' && aiRef.current.enabled) {
          aiRef.current.open();
          return true;
        }
        const s = slashRef.current;
        if (!s.slash || !s.items.length) return false;
        if (ev.key === 'ArrowDown') { setSlashIdx((i) => (i + 1) % s.items.length); return true; }
        if (ev.key === 'ArrowUp') { setSlashIdx((i) => (i - 1 + s.items.length) % s.items.length); return true; }
        if (ev.key === 'Enter') { runSlash(editorRef.current!, s.items[s.slashIdx]); return true; }
        if (ev.key === 'Escape') { setSlash(null); return true; }
        return false;
      },
    },
    onUpdate: ({ editor: ed, transaction }) => { if (isRealEdit(transaction)) { shown.current = null; schedule('content', ed.getJSON()); } },
    onTransaction: ({ editor: ed }) => {
      const q = settingsRef.current.editor.slash === false ? null : slashQuery(ed);
      if (!q) { if (slashRef.current.slash) setSlash(null); return; }
      const c = ed.view.coordsAtPos(q.from);
      const host = hostRef.current!.getBoundingClientRect();
      if (!slashRef.current.slash || slashRef.current.slash.query !== q.query) setSlashIdx(0);
      setSlash({ query: q.query, top: c.bottom - host.top + hostRef.current!.scrollTop + 6, left: c.left - host.left });
    },
  });
  const editorRef = useRef<TEditor | null>(null);
  editorRef.current = editor;
  useQuoteReactions(editor, cm.data?.reactions, (q, e) => void react(e, q));
  useEffect(() => { if (editor && editor.isEditable !== canEdit) editor.setEditable(canEdit); }, [editor, canEdit]);
  // 편집기 밖(새로 만들기 메뉴·목록 오른쪽 클릭)에서 고른 동작을 이 노트가 열리면 실행
  const intentRef = useRef<(k: NoteIntent) => void>(() => {});
  // 새로 만들기(음성 메모·사진·파일·스케치)로 막 만든 노트: 고르기를 취소하면 빈 노트를 남기지 않는다
  const blankIntentRef = useRef(false);
  const dropIfBlank = async () => {
    if (!blankIntentRef.current) return;
    blankIntentRef.current = false;
    const ed = editorRef.current;
    if (note.title.trim() || (ed && !ed.isEmpty)) return;
    flush();
    await safe(async () => { await repo.trashNote(note.guid); await repo.expungeNote(note.guid); });
    onClosed();
  };
  intentRef.current = (k) => {
    if (!editor) return;
    const title = note.title;
    if (['record', 'image', 'file', 'sketch'].includes(k)) blankIntentRef.current = !title.trim() && editor.isEmpty;
    if (k === 'record') setRecording(true);
    else if (k === 'image') attach(editor, 'image/*', () => void dropIfBlank());
    else if (k === 'file') attach(editor, undefined, () => void dropIfBlank());
    else if (k === 'sketch') void insertSketch(editor, myFiles, (m) => toast(m), undefined, () => void dropIfBlank());
    else if (k === 'move' || k === 'copy') setPickNb(k);
    else if (k === 'tags') tagInputRef.current?.focus();
    else if (k === 'info') setInfo(true);
    else if (k === 'history') setHistory(true);
    else if (k === 'share') share?.open(note.guid);
    else if (k === 'print' || k === 'pdf') { if (k === 'pdf') toast("인쇄 창의 '대상'에서 'PDF로 저장'을 고르세요."); printNote(title, editor.view.dom, printMeta()); }
    else if (k === 'template') void (async () => {
      const name = await prompt({ title: '템플릿으로 저장', label: '템플릿 이름', initial: title || '' });
      if (name == null) return;
      const t = await safe(() => repo.saveNoteAsTemplate(note.guid, name));
      if (t) toast(`'${t.name}' 템플릿을 저장했습니다. 사이드바 '템플릿'에서 고칠 수 있습니다.`);
    })();
  };
  useEffect(() => {
    if (!editor) return;
    const run = () => { const k = takeNoteIntent(note.guid); if (k && (canEdit || !['record', 'image', 'file', 'sketch', 'tags'].includes(k))) intentRef.current(k); };
    run();
    return onNoteIntent(run);
  }, [editor, note.guid]); // eslint-disable-line react-hooks/exhaustive-deps

  // 검색 결과에서 열었으면 본문의 찾은 곳으로 (제목·태그로만 걸린 노트는 그냥 연다)
  useEffect(() => {
    if (!editor) return;
    const run = () => {
      const q = takeNoteFind(note.guid);
      if (q == null) return;
      const text = findTarget(q, note.content);
      setFind(text ? { replace: false, key: Date.now(), initial: text } : null);
    };
    run();
    return onNoteFind(run);
  }, [editor, note.guid, note.content]);

  // ⌘F / Ctrl+F 노트 안 찾기 · ⌥⌘F / Ctrl+H 바꾸기
  const onFindKeys = (e: React.KeyboardEvent) => {
    const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (!mod || e.shiftKey) return;
    if (e.code === 'KeyF' && !e.altKey) { e.preventDefault(); e.stopPropagation(); setFind({ replace: false, key: Date.now() }); }
    else if ((isMac && e.altKey && e.code === 'KeyF') || (!isMac && !e.altKey && e.code === 'KeyH')) { e.preventDefault(); e.stopPropagation(); setFind({ replace: true, key: Date.now() }); }
  };

  // 다른 기기에서 고친 내용이 동기화로 들어오면, 이 화면에서 고치는 중이 아닐 때만 반영한다.
  useEffect(() => {
    if (note.dirty || Object.keys(pending.current).length) return;
    if (note.title !== title) setTitle(note.title);
    const saved = JSON.stringify(note.content);
    if (editor && shown.current !== saved) {
      if (JSON.stringify(editor.getJSON()) !== saved) editor.commands.setContent(safeDoc(note.content) as object, { emitUpdate: false });
      shown.current = saved;
    }
  }, [note.usn, note.dirty, note.title, note.content, editor]);
  const hostRef = useRef<HTMLDivElement>(null);

  const nb = notebooks.find((n) => n.guid === note.notebookGuid);
  const printMeta = () => [nb?.name, `수정 ${new Date(note.updated).toLocaleString('ko-KR')}`, note.tagGuids.map((g) => tags.find((t) => t.guid === g)?.name).filter(Boolean).map((n) => `#${n}`).join(' ')].filter(Boolean).join(' · ');
  const isShortcut = shortcuts.some((s) => s.kind === 'note' && s.id === note.guid);

  const trash = async () => {
    flush();
    await repo.trashNote(note.guid);
    toast(`'${noteTitle(note)}'을(를) 휴지통으로 옮겼습니다`, { label: '실행 취소', run: () => repo.restoreNote(note.guid) });
    onClosed();
  };

  const saveAsTemplate = async () => {
    await flush();
    const name = await prompt({ title: '템플릿으로 저장', label: '템플릿 이름', initial: title || '' });
    if (name == null) return;
    const t = await safe(() => repo.saveNoteAsTemplate(note.guid, name));
    if (t) toast(`'${t.name}' 템플릿을 저장했습니다. 사이드바 '템플릿'에서 고칠 수 있습니다.`);
  };
  const copyLink = () => copyNoteLink(note.guid, title).then(() => toast('노트 링크를 복사했습니다. 다른 노트에 붙여 넣으세요.'), () => toast('클립보드에 쓰지 못했습니다.'));
  /** 노트 링크 복사 (Evernote Alt+Ctrl+L): 웹에서 여는 주소. 서버가 없으면 내부 링크로 */
  const copyWebLink = () => {
    const url = noteWebUrl(note.guid);
    if (!url) return void copyLink();
    navigator.clipboard.writeText(url).then(() => toast('노트 링크를 복사했습니다. 브라우저에서 열면 웹에서 이 노트가 열립니다.'), () => toast('클립보드에 쓰지 못했습니다.'));
  };
  const print = () => { void flush(); printNote(title, editor?.view.dom ?? null, printMeta()); };

  // 데스크톱 메뉴 막대 '노트'·'파일' 메뉴 (src/desktop/menu.ts가 NOTE_CMD 이벤트로 보냄)
  const noteCmd = (id: string) => {
    if (readOnly) return id === 'note-print' && print();
    switch (id) {
      case 'paste-plain':
        // 편집 › 현재 서식에 맞게 붙여넣기 (메뉴를 눌렀을 때. Ctrl+Shift+V는 편집기가 바로 처리)
        void navigator.clipboard.readText().then((t) => { if (t && editor) { editor.commands.focus(); editor.view.pasteText(t); } }, () => toast(`${keyLabel('⌥⇧⌘V', 'Ctrl+Shift+V')}로 붙여넣어 주세요.`));
        return;
      case 'note-window': case 'note-light': if (desktop?.openInWindow) { void flush(); desktop.openInWindow(note.guid); } return;
      case 'note-tab': if (desktop?.openInNewTab) { flush(); desktop.openInNewTab(note.guid); } return;
      case 'note-share': if (share) { flush(); share.open(note.guid); } else toast('공유는 서버에 로그인했을 때 쓸 수 있습니다.'); return;
      case 'note-move': void flush(); setPickNb('move'); return;
      case 'note-copy': void flush(); setPickNb('copy'); return;
      case 'note-duplicate': flush(); safe(() => repo.duplicateNote(note.guid)); return;
      case 'note-tags': tagInputRef.current?.focus(); return;
      case 'note-shortcut': safe(() => repo.toggleShortcut({ kind: 'note', id: note.guid })); return;
      case 'note-template': void saveAsTemplate(); return;
      case 'note-link': copyWebLink(); return;
      case 'note-internal-link':
        void copyInternalLink(note.guid, title).then(() => toast('내부 링크를 복사했습니다. 다른 앱에 붙여 넣고 누르면 이 앱에서 노트가 열립니다.'), () => toast('클립보드에 쓰지 못했습니다.'));
        return;
      case 'note-find': setFind({ replace: true, key: Date.now() }); return;
      case 'note-info': void flush(); setInfo(true); return;
      case 'note-history': if (getSession()) { void flush(); setHistory(true); } else toast('노트 기록은 서버에 로그인했을 때 볼 수 있습니다.'); return;
      case 'note-print': print(); return;
      case 'note-export-pdf': toast("인쇄 창의 '대상'에서 'PDF로 저장'을 고르세요."); print(); return;
      case 'note-export': void flush().then(() => safe(() => exportNotesToEnex([note.guid], noteTitle({ title, diary: note.diary })))); return;
      case 'note-trash': void trash(); return;
    }
  };
  const noteCmdRef = useRef(noteCmd);
  noteCmdRef.current = noteCmd;
  useEffect(() => {
    const on = (e: Event) => noteCmdRef.current((e as CustomEvent<string>).detail);
    window.addEventListener(NOTE_CMD, on);
    return () => window.removeEventListener(NOTE_CMD, on);
  }, []);

  // 공유 중인 내 노트: 같이 연 사람들의 커서 이름표
  const peers = usePresence(editor, me && note.usn > 0 && share?.isShared(note.guid) ? { owner: me, guid: note.guid } : null);

  const addLinkCard = async (ed: TEditor) => {
    if (!rich.linkPreview) return toast('링크 카드는 서버에 로그인했을 때 쓸 수 있습니다.');
    const url = (await prompt({ title: '링크 카드', label: '웹 페이지 주소', initial: 'https://' }))?.trim();
    if (!url || url === 'https://') return;
    if (!/^https?:\/\//i.test(url)) return toast('http, https 주소만 쓸 수 있습니다.');
    try {
      const p = await rich.linkPreview(url);
      ed.chain().focus().insertLinkCard({ ...p, url: p.url || url }).run();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };
  const cardFromLink = async () => {
    if (!editor) return;
    const err = await linkToCard(editor, rich);
    if (err) toast(err);
  };

  /** 새 노트를 만들고 커서 자리에 그 노트 링크를 넣는다 (Evernote '새 연결 노트') */
  const newLinkedNote = async (ed: TEditor) => {
    const t = await prompt({ title: '새 연결 노트', label: '새 노트 제목', initial: '', confirmText: '만들기' });
    if (t == null) return;
    const n = await safe(() => repo.createNote(note.notebookGuid, { title: t.trim() }));
    if (n) ed.chain().focus().insertNoteLink({ guid: n.guid, title: noteTitle(n) }).run();
  };
  /** 날짜 언급: '내일', '금요일', '12/25' 처럼 적으면 날짜로 넣는다 */
  const dateMention = async (ed: TEditor) => {
    const w = await prompt({ title: '날짜 넣기', label: "오늘 · 내일 · 다음 주 월요일 · 3일 뒤 · 12/25 · 2027-01-05", initial: '내일', confirmText: '넣기' });
    if (w == null) return;
    const d = parseDateWord(w);
    if (!d) { toast('날짜로 알아듣지 못했어요. 예: 내일, 금요일, 12/25'); return; }
    ed.chain().focus().insertContent(`${dateLabel(d)} `).run();
  };

  const hasDetails = hasDetailsNode(editor);
  const setLink = async () => {
    if (!editor) return;
    const prev = editor.getAttributes('link').href as string | undefined;
    const url = await prompt({ title: '링크', label: 'URL (비우면 링크 제거)', initial: prev ?? 'https://' });
    if (url == null) return;
    if (!url.trim() || url.trim() === 'https://') editor.chain().focus().unsetLink().run();
    else if (/^(https?:|mailto:|tel:)/i.test(url.trim())) editor.chain().focus().extendMarkRange('link').setLink({ href: url.trim() }).run();
    else toast('http, https, mailto, tel 링크만 쓸 수 있습니다.');
  };

  return (
    <div ref={rootRef} className="relative flex min-w-0 flex-1 flex-col" onKeyDownCapture={onFindKeys} onFocusCapture={() => setTbActive(true)} onPointerDownCapture={(e) => { if ((e.target as Element).closest('.ProseMirror, textarea')) setTbActive(true); }}>
      {/* 헤더: 경로 · 저장 상태 · ··· */}
      <header className="@container flex h-[62px] shrink-0 items-center gap-2 px-4">
        {/* 좁은 창(데스크톱 640~)에서는 경로를 줄여 공유 단추와 겹치지 않게: 제목 → 노트북 순으로 숨김 */}
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden text-[13px] text-ink-2">
          {/* 좁은 화면은 목록과 편집기를 하나씩만 보여 주므로 숨기고 넓힐 것이 없다 */}
          <span className={isDesktop ? 'contents' : 'contents max-md:hidden'}>
          {!lay.expanded && <TB label={lay.listHidden ? '노트 목록 보이기' : '노트 목록 숨기기'} onClick={() => noteLayout.setListHidden(!lay.listHidden)}>{lay.listHidden ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}</TB>}
          <TB label={lay.expanded ? '크게 보기 끝내기 (Esc)' : '노트 크게 보기'} active={lay.expanded} onClick={() => noteLayout.setExpanded(!lay.expanded)}>{lay.expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</TB>
          </span>
          <div className="mx-1 h-4 w-px shrink-0 bg-line @max-[400px]:hidden" />
          <div className="flex min-w-0 items-center gap-1 @max-[400px]:hidden">
          {readOnly ? (
            <span className="truncate">{nb?.stack ? `${nb.stack} › ` : ''}{nb?.name ?? '노트북 없음'}</span>
          ) : (
            <Menu
              label="노트북 바꾸기"
              align="left"
              trigger={<span className="block max-w-[260px] truncate px-1 text-[13px]">{nb?.stack ? `${nb.stack} › ` : ''}{nb?.name ?? '노트북 없음'}</span>}
              items={notebooks.map((n) => ({ label: (n.guid === note.notebookGuid ? '✓ ' : '   ') + (n.stack ? `${n.stack} › ` : '') + n.name, onSelect: () => safe(() => repo.moveNote(note.guid, n.guid)) }))}
            />
          )}
          <ChevronRight size={13} className="shrink-0 @max-[560px]:hidden" />
          <span className="truncate @max-[560px]:hidden">{noteTitle({ title, diary: note.diary })}</span>
          </div>
        </div>
        {readOnly ? (
          <>
            <button onClick={() => safe(() => repo.restoreNote(note.guid))} className="h-8 rounded-full bg-accent px-3.5 text-[13px] font-semibold text-white">복원</button>
            <button
              onClick={async () => {
                if (await confirm({ title: '영구 삭제', body: '이 노트를 영구 삭제합니다. 되돌릴 수 없습니다.', confirmText: '영구 삭제', danger: true })) {
                  await safe(() => repo.expungeNote(note.guid));
                  onClosed();
                }
              }}
              className="h-8 rounded-full px-3 text-[13px] font-medium text-danger hover:bg-surface"
            >
              영구 삭제
            </button>
          </>
        ) : (
          <>
          <PeerAvatars peers={peers} />
          {/* Evernote 공유 분할 단추: [공유][링크 복사] */}
          {share && (
            <div className="flex h-[34px] items-stretch">
              <button
                onClick={() => { flush(); share.open(note.guid); }}
                title={share.isShared(note.guid) ? '공유 중 · 공유 설정' : '노트 공유'}
                className="flex items-center gap-1.5 rounded-l-lg bg-primary px-3 text-[12px] font-semibold text-on-primary hover:brightness-105"
              >
                {share.isShared(note.guid) && <Users size={14} />}{share.isShared(note.guid) ? '공유 중' : '공유'}
              </button>
              <button onClick={() => void copyLink()} title="링크 복사" aria-label="링크 복사"
                className="flex w-[34px] items-center justify-center rounded-r-lg border-l border-black/25 bg-primary text-on-primary hover:brightness-105"><Link2 size={15} /></button>
            </div>
          )}
          <NoteActionsButton
            trash={trash}
            info={[['만든 날짜', new Date(note.created).toLocaleString('ko-KR', { dateStyle: 'long', timeStyle: 'short' })], ['마지막 수정', relTime(note.updated)], ...(note.attributes.author ? [['작성자', note.attributes.author] as [string, string]] : [])]}
            groups={[
              ...(desktop?.openInNewTab || desktop?.openInWindow ? [{ items: [{ label: '열기', icon: <ExternalLink />, onSelect: () => {}, sub: [
                ...(desktop?.openInNewTab ? [{ label: '새 탭에서 열기', onSelect: () => { flush(); desktop.openInNewTab!(note.guid); } }] : []),
                ...(desktop?.openInWindow ? [{ label: '새 창에서 열기', onSelect: () => { void flush(); desktop.openInWindow!(note.guid); } }] : []),
              ] }] }] : []),
              { title: '정리', items: [
                { label: '이동', icon: <FolderInput />, keywords: '노트북 옮기기', onSelect: () => { void flush(); setPickNb('move'); } },
                { label: '태그 고치기', icon: <TagIcon />, keywords: 'tag', onSelect: () => tagInputRef.current?.focus() },
                { label: isShortcut ? '바로가기에서 빼기' : '바로가기에 추가', icon: <Star />, keywords: 'shortcut', onSelect: () => safe(() => repo.toggleShortcut({ kind: 'note', id: note.guid })) },
                { label: note.attributes.pinned != null ? '노트북 고정 풀기' : '노트북에 고정', icon: <Pin />, keywords: 'pin 목록 맨 위', onSelect: () => safe(() => repo.setNotePinned(note.guid, note.attributes.pinned == null)) },
                { label: '홈에 고정', icon: <Pin />, keywords: 'pin home 위젯', onSelect: () => void safe(async () => { await pinToHome(note.guid); toast('홈에 고정 노트 위젯으로 더했습니다.'); }) },
              ] },
              { title: '이 노트로 만들기', items: [
                { label: '복제', icon: <CopyPlus />, onSelect: () => { flush(); safe(() => repo.duplicateNote(note.guid)); } },
                { label: '다른 노트북에 복사', icon: <Copy />, onSelect: () => { void flush(); setPickNb('copy'); } },
                { label: '템플릿으로 저장', icon: <LayoutTemplate />, onSelect: () => void saveAsTemplate() },
              ] },
              { title: '공유·링크', items: [
                ...(share ? [{ label: '공유', icon: <Share2 />, onSelect: () => { flush(); share.open(note.guid); } }] : []),
                { label: '링크 복사', icon: <Link2 />, keywords: '노트 링크', onSelect: () => void copyLink() },
                ...(share?.mail ? [{ label: '메일로 보내기', icon: <Mail />, onSelect: () => { void flush(); share.mail!(note.guid); } }] : []),
              ] },
              { title: '도구·정보', items: [
                { label: '노트에서 찾기', icon: <Search />, keywords: '바꾸기 find replace', onSelect: () => setFind({ replace: false, key: Date.now() }) },
                { label: '접는 구역', icon: <ListCollapse />, disabled: !hasDetails, onSelect: () => {}, sub: [
                  { label: '모두 접기', onSelect: () => editor && setAllDetails(editor, false) },
                  { label: '모두 펼치기', onSelect: () => editor && setAllDetails(editor, true) },
                ] },
                ...(getSession() ? [{ label: '노트 기록', icon: <History />, onSelect: () => { void flush(); setHistory(true); } }] : []),
                { label: '노트 정보', icon: <Info />, onSelect: () => { void flush(); setInfo(true); } },
                ...(canEdit ? [note.diary
                  ? { label: '일기 칸 떼기 (보통 노트로)', icon: <NotebookPen />, onSelect: () => { void flush(); safe(() => clearDiary(note.guid)); } }
                  : { label: '일기로 바꾸기', icon: <NotebookPen />, keywords: 'diary 여행 journey', onSelect: async () => {
                    await flush();
                    const drop = await safe(() => convertToDiary(note.guid, undefined, { keepContent: true }));
                    const first = editor?.state.doc.firstChild;
                    if (drop && editor && first) editor.chain().deleteRange({ from: 0, to: first.nodeSize }).run();
                  } }] : []),
                { label: note.attributes.editProtected ? '편집 보호 끄기' : '편집 보호 켜기', icon: <ShieldCheck />, onSelect: () => { void flush(); setUnlocked(false); safe(() => repo.setNoteProtected(note.guid, !note.attributes.editProtected)); } },
              ] },
              ...(ai.on.edit ? [{ title: 'AI', items: [
                { label: 'AI로 노트 정리', icon: <Sparkles />, onSelect: () => openAi('cleanup') },
                { label: 'AI 회의 요약', icon: <Sparkles />, onSelect: () => openAi('meeting') },
                { label: 'AI로 제목 제안', icon: <Sparkles />, onSelect: () => openAi('title') },
              ] }] : []),
              { title: '내보내기', items: [
                { label: '인쇄', icon: <Printer />, onSelect: print },
                { label: 'PDF로 내보내기', icon: <FileDown />, onSelect: () => { void flush(); toast("인쇄 창의 '대상'에서 'PDF로 저장'을 고르세요."); printNote(title, editor?.view.dom ?? null, printMeta()); } },
                { label: 'Markdown으로 내보내기', icon: <FileDown />, onSelect: () => { flush(); download(`${(noteTitle({ title, diary: note.diary })).replace(/[\\/:*?"<>|]/g, '_')}.md`, toMarkdown(title, editor?.getJSON() ?? note.content)); } },
                { label: 'ENEX로 내보내기', icon: <FileDown />, onSelect: async () => { await flush(); await safe(() => exportNotesToEnex([note.guid], noteTitle({ title, diary: note.diary }))); } },
                { label: 'HTML로 내보내기', icon: <FileDown />, onSelect: async () => { await flush(); const { exportNotesHtml } = await import('./exportHtml'); await safe(() => exportNotesHtml(noteTitle({ title, diary: note.diary }), [{ ...note, title, content: editor?.getJSON() ?? note.content }])); } },
              ] },
            ]}
          />
          </>
        )}
      </header>

      {readOnly && <div className="bg-surface px-6 py-2 text-[13px] text-ink-2">휴지통에 있는 노트입니다. 복원하면 다시 고칠 수 있습니다.</div>}
      {!readOnly && note.attributes.editProtected && (
        <div className="flex items-center gap-2 bg-surface px-6 py-2 text-[13px] text-ink-2" role="status">
          <ShieldCheck size={15} className="shrink-0 text-accent" />
          <span className="flex-1">{locked ? '편집 보호가 켜진 노트입니다. 실수로 고치지 않도록 읽기 전용으로 열었습니다.' : '편집 보호를 잠시 풀었습니다. 다른 노트로 가면 다시 잠깁니다.'}</span>
          {locked
            ? <button onClick={() => setUnlocked(true)} className="h-7 shrink-0 rounded-full bg-accent px-3 text-[12px] font-semibold text-white">편집하기</button>
            : <button onClick={() => setUnlocked(false)} className="h-7 shrink-0 rounded-full border border-line px-3 text-[12px] font-medium text-ink hover:bg-app">다시 잠그기</button>}
        </div>
      )}
      {find && editor && <FindBar key={find.key} editor={editor} canReplace={canEdit} replace={find.replace} initial={find.initial} onClose={() => setFind(null)} toast={(m) => toast(m)} />}
      {info && (
        <NoteInfoDialog note={note} title={title} notebook={nb} tags={tags} readOnly={!canEdit} onClose={() => setInfo(false)}
          onHistory={getSession() ? () => setHistory(true) : undefined}
          onSave={async (p) => {
            if (p.title !== undefined) { setTitle(p.title); schedule('title', p.title); await flush(); }
            await safe(() => repo.updateNoteInfo(note.guid, { ...p, title: undefined }));
          }} />
      )}
      {pickNb && (
        <NotebookPickDialog title={pickNb === 'move' ? '노트 이동' : '다른 노트북에 복사'} confirmText={pickNb === 'move' ? '이동' : '복사'} notebooks={notebooks} current={pickNb === 'move' ? note.notebookGuid : undefined}
          onClose={() => setPickNb(null)}
          onPick={async (g) => {
            const mode = pickNb;
            setPickNb(null);
            if (mode === 'move') { await safe(() => repo.moveNote(note.guid, g)); toast(`'${notebooks.find((n) => n.guid === g)?.name ?? ''}'(으)로 옮겼습니다.`); }
            else { const c = await safe(() => repo.duplicateNote(note.guid)); if (c) { await safe(() => repo.moveNote(c.guid, g)); toast(`'${notebooks.find((n) => n.guid === g)?.name ?? ''}'에 사본을 만들었습니다.`); } }
          }} />
      )}

      {/* 서식 툴바 — Evernote 순서. 본문에 포커스가 없으면 접고 '고친 날짜'만 보인다 */}
      {editor && canEdit && !tbActive && (
        <button type="button" onClick={() => { setTbActive(true); editor.commands.focus(); }} className="flex h-11 shrink-0 items-center px-4 text-left text-[13px] text-ink-3" title="눌러서 서식 도구 보기">
          {relTime(note.updated)} 수정
        </button>
      )}
      {editor && canEdit && tbActive && (
        <div className="flex h-11 shrink-0 items-center gap-0.5 sn-noscrollbar overflow-x-auto px-3" role="toolbar" aria-label="서식">
          <InsertMenu onRun={(it) => runSlash(editor, it)} hide={(id) => (id === 'event' && !planner) || (id === 'record' && !canRecord())} />
          {/* Evernote 순서: 넣기 · 녹음 · 작업 · 일정 | 실행 취소·다시 | AI · Aa · 글꼴 · 크기 · 글자색 · B I U · 형광펜 | 목록 넷 | 링크 · 더 보기 */}
          {canRecord() && <TB label="음성 메모" active={recording} onClick={() => setRecording(true)}><AudioLines size={16} /></TB>}
          <TB label="작업" onClick={addTask}><CircleCheck size={16} /></TB>
          {planner && <TB label="일정" onClick={addEvent}><CalendarDays size={16} /></TB>}
          <Sep />
          <TB label={`실행 취소 (${keyLabel('⌘Z', 'Ctrl+Z')})`} onClick={() => editor.chain().focus().undo().run()}><Undo2 size={16} /></TB>
          <TB label={`다시 실행 (${keyLabel('⇧⌘Z', 'Ctrl+Y')})`} onClick={() => editor.chain().focus().redo().run()}><Redo2 size={16} /></TB>
          <Sep />
          {ai.on.edit && <AiMenu open={(a) => openAi(a)} />}
          <HeadingMenu editor={editor} onToggle={() => void insertToggle(editor)} />
          <FontMenu editor={editor} />
          <SizeMenu editor={editor} />
          <Popover label="글자색"
            trigger={<span className="flex items-center gap-0.5 px-1"><span className={`h-4 w-4 rounded-full ring-1 ring-line ${editor.getAttributes('textStyle').color ? '' : 'sn-auto-color'}`} style={{ background: (editor.getAttributes('textStyle').color as string | undefined) ?? undefined }} /><ChevronDown size={11} /></span>}>
            {(close) => <ColorPalette editor={editor} onDone={close} only="color" />}
          </Popover>
          <TB label={`굵게 (${keyLabel('⌘B', 'Ctrl+B')})`} active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}><Bold size={16} /></TB>
          <TB label={`기울임 (${keyLabel('⌘I', 'Ctrl+I')})`} active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic size={16} /></TB>
          <TB label={`밑줄 (${keyLabel('⌘U', 'Ctrl+U')})`} active={editor.isActive('underline')} onClick={() => editor.chain().focus().toggleUnderline().run()}><UnderlineIcon size={16} /></TB>
          <Popover label="형광펜"
            trigger={<span className="flex items-center gap-0.5 px-1"><Highlighter size={16} style={{ color: (editor.getAttributes('highlight').color as string | undefined) ?? undefined }} /><ChevronDown size={11} /></span>}>
            {(close) => <ColorPalette editor={editor} onDone={close} only="highlight" groups={settings.notes?.highlight} />}
          </Popover>
          <Sep />
          <TB label="글머리 목록" active={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()}><List size={16} /></TB>
          <TB label="번호 목록" active={editor.isActive('orderedList')} onClick={() => editor.chain().focus().toggleOrderedList().run()}><ListOrdered size={16} /></TB>
          <TB label="체크리스트" active={editor.isActive('taskList')} onClick={() => editor.chain().focus().toggleTaskList().run()}><ListChecks size={16} /></TB>
          <TB label="토글" onClick={() => void insertToggle(editor)}><ListCollapse size={16} /></TB>
          <Sep />
          <TB label="링크" active={editor.isActive('link')} onClick={setLink}><LinkIcon size={16} /></TB>
          <MoreFormatMenu editor={editor} extra={[
            { label: '커서의 링크를 카드로', disabled: !editor.isActive('link'), run: () => void cardFromLink() },
            { label: '고른 글 암호화', disabled: editor.state.selection.empty, run: () => void encryptSelection(editor) },
          ]} />
        </div>
      )}
      {editor && !readOnly && recording && (
        <RecorderBar
          onCancel={() => { setRecording(false); void dropIfBlank(); }}
          onError={(m) => toast(m)}
          onDone={(file) => {
            setRecording(false);
            blankIntentRef.current = false;
            const ed = editorRef.current;
            if (ed) void insertFiles(ed, [file], myFiles, (m) => toast(m), insertPos(ed));
          }}
        />
      )}
      {editor && !readOnly && editor.isActive('table') && <TableBar editor={editor} />}

      <div ref={hostRef} className="relative flex-1 overflow-y-auto">
        <div className="flex justify-center">
        <div
          className={`min-w-0 flex-1 pb-24 pt-6 max-lg:px-8 ${settings.editor.fullWidth ? 'px-12' : 'max-w-[900px] px-[86px]'} ${settings.editor.strikeDone === false ? 'sn-nostrike' : ''}`}
          style={{ ['--sn-font' as string]: settings.notes?.font ?? undefined, ['--sn-color' as string]: settings.notes?.color ?? undefined, ...headVars(settings.notes?.heads), ['--sn-size' as string]: settings.notes?.size && settings.notes.size !== 16 ? `${settings.notes.size}px` : undefined }}
        >
          <div className="mb-1 flex min-w-0 items-center gap-1.5 text-[13px] text-ink-2">
            {!canEdit && <span className="shrink-0">{relTime(note.updated)} 수정</span>}
            {note.attributes.sourceURL && /^https?:\/\//i.test(note.attributes.sourceURL) && !startsWithSource(note.content as PMNode, note.attributes.sourceURL) && (
              // 웹 클리퍼로 저장한 노트: 원본 페이지 링크 (새 클리퍼는 본문 첫 줄, 제목 바로 밑에 넣으므로 그때는 숨김)
              <a href={note.attributes.sourceURL} target="_blank" rel="noreferrer noopener" title={note.attributes.sourceURL} className="min-w-0 truncate text-link hover:underline">
                · 원본 {hostOf(note.attributes.sourceURL)}
              </a>
            )}
          </div>
          <TitleArea
            value={title}
            readOnly={!canEdit}
            placeholder={isDiary(note) ? '제목 (선택)' : '제목'}
            autoFocus={focusTitle}
            onChange={(e) => {
              const v = e.target.value.replace(/\n/g, '');
              setTitle(v);
              schedule('title', v);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (!editor) return;
                editor.view.focus(); // 동기 포커스 — 다음 입력이 제목에 남지 않게
                editor.commands.setTextSelection(1);
              }
            }}
          />
          {isDiary(note) && <DiaryBar note={note} readOnly={!canEdit} />}
          <NoteTasks noteGuid={note.guid} readOnly={readOnly} focusKey={taskFocus} editor={editor} />
          <EditorContent editor={editor} className={!readOnly && !title.trim() && note.contentLength === 0 && !note.resources?.length ? 'sn-blank' : undefined} />
          <BodyTaskPortals slots={taskSlots} readOnly={readOnly} />
          {!readOnly && !title.trim() && note.contentLength === 0 && !note.resources?.length && (
            <div className="mt-6 text-[13px]">
              {settings.ai.assistant && getSession() && (
                <>
                  <div className="mb-2 text-[12px] font-medium text-ink-3">AI 프롬프트로 시작</div>
                  <div className="mb-6 flex flex-wrap gap-2.5">
                    {START_PROMPTS.map((p) => (
                      <button key={p.label} onClick={() => window.dispatchEvent(new CustomEvent('sn:ask', { detail: p.text }))} className="flex h-8 items-center gap-1.5 rounded-full bg-surface px-3 font-medium text-ink-menu hover:brightness-110">
                        <span aria-hidden>{p.icon}</span> {p.label}
                      </button>
                    ))}
                  </div>
                </>
              )}
              <div className="mb-2 text-[12px] font-medium text-ink-3">템플릿으로 시작</div>
              <button onClick={() => setTplPick('apply')} className="flex h-8 items-center gap-1.5 rounded-full bg-surface px-3 font-medium text-ink-menu hover:brightness-110"><LayoutTemplate size={14} /> 내 템플릿</button>
            </div>
          )}
          <Backlinks guid={note.guid} onOpen={(g) => openNoteRef.current(g)} />
          {settings.ai.search && <RelatedNotes guid={note.guid} usn={note.usn} onOpen={(g) => openNoteRef.current(g)} />}
        </div>
        {editor && settings.editor.floatToc && <FloatingToc editor={editor} />}
        </div>

        {editor && slash && items.length > 0 && (
          <div className="absolute z-20 max-h-[320px] w-[280px] overflow-y-auto rounded-xl bg-app py-2 shadow-pop" style={{ top: slash.top, left: slash.left }} role="listbox">
            {items.map((it, i) => (
              <div key={it.id}>
                {(i === 0 || items[i - 1].section !== it.section) && <div className="px-4 pb-1 pt-2 text-[12px] font-semibold text-ink-3">{it.section}</div>}
                <button
                  role="option"
                  aria-selected={i === slashIdx}
                  onMouseDown={(e) => { e.preventDefault(); runSlash(editor, it); }}
                  onMouseEnter={() => setSlashIdx(i)}
                  className={`mx-2 block w-[calc(100%-16px)] rounded-md px-2 py-1.5 text-left text-[14px] font-medium text-ink-menu ${i === slashIdx ? 'bg-surface' : ''}`}
                >
                  {it.label}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {editor && canEdit && !settings.editor.hideBubble && (
        <BubbleMenu editor={editor} className="flex items-center gap-0.5 rounded-lg bg-app p-0.5 shadow-pop ring-1 ring-line">
          <TB label="굵게" active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}><Bold size={15} /></TB>
          <TB label="기울임" active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic size={15} /></TB>
          <TB label="밑줄" active={editor.isActive('underline')} onClick={() => editor.chain().focus().toggleUnderline().run()}><UnderlineIcon size={15} /></TB>
          <TB label="취소선" active={editor.isActive('strike')} onClick={() => editor.chain().focus().toggleStrike().run()}><Strikethrough size={15} /></TB>
          <Popover label="글자색·형광펜" trigger={<span className="flex items-center px-1.5"><Highlighter size={15} /></span>}>{(close) => <ColorPalette editor={editor} onDone={close} groups={settings.notes?.highlight} />}</Popover>
          <Sep />
          <HeadingMenu editor={editor} onToggle={() => void insertToggle(editor)} />
          <TB label="링크" active={editor.isActive('link')} onClick={setLink}><LinkIcon size={15} /></TB>
          {editor.isActive('link') && <TB label="링크를 카드로" onClick={() => void cardFromLink()}><PanelTop size={15} /></TB>}
          {me && (
            <>
              <Sep />
              <TB label="댓글" onClick={() => { setAiPanel(null); setComments({ text: selectedQuote(editor), key: Date.now() }); }}><MessageSquarePlus size={15} /></TB>
              <ReactionButton label="반응" capture={() => selectedQuote(editor)} onPick={(e, q) => void react(e, q)} />
            </>
          )}
          <Sep />
          <TB label="위 첨자" active={editor.isActive('superscript')} onClick={() => editor.chain().focus().toggleSuperscript().run()}><SupIcon size={15} /></TB>
          <TB label="아래 첨자" active={editor.isActive('subscript')} onClick={() => editor.chain().focus().toggleSubscript().run()}><SubIcon size={15} /></TB>
          <TB label="인라인 코드" active={editor.isActive('code')} onClick={() => editor.chain().focus().toggleCode().run()}><Code size={15} /></TB>
          <TB label="서식 지우기" onClick={() => editor.chain().focus().unsetAllMarks().run()}><Eraser size={15} /></TB>
          <TB label="고른 글 암호화" onClick={() => void encryptSelection(editor)}><Lock size={15} /></TB>
          {ai.on.edit && <TB label="AI로 다듬기" onClick={() => openAi()}><Sparkles size={15} className="text-primary" /></TB>}
        </BubbleMenu>
      )}

      {/* 하단 바: 태그 · 저장 상태 */}
      <footer className="@container flex min-h-10 shrink-0 items-center gap-2 border-t border-line px-4 py-1.5">
        <ReminderButton note={note} disabled={readOnly} />
        <TagIcon size={15} className="shrink-0 text-ink-2" />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
          {note.tagGuids.map((g) => {
            const t = tags.find((x) => x.guid === g);
            return t && (
              <span key={g} className="flex items-center gap-1 rounded-full bg-surface py-0.5 pl-2.5 pr-1 text-[12px] text-ink" style={tagChipStyle(t)}>
                {t.name}
                {!readOnly && <button aria-label={`${t.name} 태그 떼기`} onClick={() => safe(() => repo.removeTagFromNote(note.guid, g))} className="rounded-full p-0.5 text-ink-2 hover:text-ink"><X size={12} /></button>}
              </span>
            );
          })}
          {!readOnly && <TagInput inputRef={tagInputRef} onAdd={(name) => safe(() => repo.addTagToNote(note.guid, name))} suggestions={tags.filter((t) => !note.tagGuids.includes(t.guid)).map((t) => t.name)} />}
        </div>
        {me && (
          <button
            onClick={() => { if (comments) setComments(null); else { setAiPanel(null); setComments({ text: null, key: Date.now() }); } }}
            aria-pressed={!!comments}
            title="댓글 보기"
            aria-label={cm.open > 0 ? `열린 댓글 ${cm.open}개` : '댓글 보기'}
            className={`flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[13px] hover:bg-surface ${comments ? 'text-primary' : 'text-ink-2'}`}
          >
            <MessageSquare size={14} /> {cm.open > 0 ? cm.open : '댓글'}
          </button>
        )}
        <span className="shrink-0 text-[13px] text-ink-3"><span className="@max-[360px]:hidden">{note.contentLength.toLocaleString('ko-KR')}자 · </span>{readOnly ? '휴지통' : save === 'saving' ? '저장 중…' : '저장됨'}</span>
      </footer>
      {editor && aiPanel && !readOnly && (
        <div className="pointer-events-none absolute inset-x-0 bottom-12 top-[92px] z-30">
          <div className="pointer-events-auto">
            <AiEditPanel
              key={aiPanel.key}
              editor={editor}
              start={aiPanel.start}
              onClose={() => setAiPanel(null)}
              onTitle={(t) => { setTitle(t); schedule('title', t); }}
            />
          </div>
        </div>
      )}
      {comments && me && (
        <div className="pointer-events-none absolute inset-x-0 bottom-12 top-[92px] z-30">
          <div className="pointer-events-auto">
            <CommentsPanel owner={me} guid={note.guid} editor={editor} state={cm} draftQuote={comments} onClose={() => setComments(null)} />
          </div>
        </div>
      )}
      {tplPick === 'apply' && (
        <TemplatePicker
          heading="이 노트에 템플릿 채우기"
          onClose={() => setTplPick(null)}
          onPick={async (id) => {
            setTplPick(null);
            const t = await repo.filledTemplate(id);
            if (!t || !editor) return;
            if (!title.trim() && t.title) { setTitle(t.title); schedule('title', t.title); }
            editor.commands.setContent(safeDoc(t.content) as object, { emitUpdate: true });
            editor.commands.focus('end');
          }}
        />
      )}
      {history && getSession() && (
        <HistoryDialog
          owner={getSession()!.user.id}
          guid={note.guid}
          source={myFiles}
          canRestore={!readOnly}
          onClose={() => setHistory(false)}
          onRestore={(v) => {
            setTitle(v.title);
            schedule('title', v.title);
            editor?.commands.setContent(safeDoc(v.content ?? { type: 'doc', content: [] }) as object, { emitUpdate: true });
          }}
        />
      )}
    </div>
  );
}

function TagInput({ onAdd, suggestions, inputRef }: { onAdd(name: string): void; suggestions: string[]; inputRef?: React.Ref<HTMLInputElement> }) {
  const [v, setV] = useState('');
  return (
    <>
      <input
        ref={inputRef}
        value={v}
        list="sn-tag-suggest"
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ',') && v.trim()) {
            e.preventDefault();
            onAdd(v.replace(/,/g, '').trim());
            setV('');
          }
        }}
        placeholder="태그 추가"
        aria-label="태그 추가"
        className="h-7 w-28 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3"
      />
      <datalist id="sn-tag-suggest">{suggestions.map((s) => <option key={s} value={s} />)}</datalist>
    </>
  );
}

export function TB({ label, active, onClick, children }: { label: string; active?: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`flex h-7 w-8 shrink-0 items-center justify-center rounded ${active ? 'bg-surface text-accent' : 'text-ink-2 hover:bg-surface hover:text-ink'}`}
    >
      {children}
    </button>
  );
}

export const Sep = () => <div className="mx-1 h-4 w-px shrink-0 bg-line" />;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** 넓은 화면에서 본문 오른쪽에 떠 있는 목차 (제목을 고치면 바로 바뀜) */
function FloatingToc({ editor }: { editor: TEditor }) {
  const [hs, setHs] = useState<TocHeading[]>(() => headingsOf(editor.state.doc));
  useEffect(() => {
    const f = () => setHs(headingsOf(editor.state.doc));
    editor.on('update', f);
    return () => { editor.off('update', f); };
  }, [editor]);
  const min = hs.length ? Math.min(...hs.map((h) => h.level)) : 1;
  return (
    <aside className="sn-float-toc hidden w-[220px] shrink-0 self-start py-16 pr-4 xl:block" aria-label="떠 있는 목차">
      <div className="mb-2 text-[12px] font-semibold text-ink-3">목차</div>
      {hs.length === 0 && <div className="text-[13px] text-ink-3">제목(큰·중간·작은 제목)을 넣으면 여기에 보여요.</div>}
      {hs.map((h, i) => (
        <button
          key={i}
          type="button"
          onClick={() => (editor.view.nodeDOM(h.pos) as HTMLElement | null)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })}
          className="block w-full truncate rounded px-1 py-0.5 text-left text-[13px] text-ink-2 hover:bg-surface hover:text-ink"
          style={{ paddingLeft: (h.level - min) * 12 + 4 }}
        >
          {h.text || '(빈 제목)'}
        </button>
      ))}
    </aside>
  );
}

/** 제목 단계별 글꼴·크기·색 → CSS 변수 */
function headVars(heads?: Partial<Record<string, { font?: string | null; size?: number; color?: string | null }>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [lv, v] of Object.entries(heads ?? {})) {
    if (v?.font) out[`--sn-${lv}-font`] = v.font;
    if (v?.size) out[`--sn-${lv}-size`] = `${v.size}px`;
    if (v?.color) out[`--sn-${lv}-color`] = v.color;
  }
  return out;
}
