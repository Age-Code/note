/**
 * 서버에만 있는 노트(나와 공유된 노트, 링크로 연 노트)를 보고 고치는 에디터.
 * 고치면 0.8초 뒤 USN을 붙여 저장한다. 다른 사람이 먼저 고쳤으면 서버본으로 바꾸고 '내 변경 다시 적용'을 띄운다.
 * 고치는 중이 아니면, 서버가 바뀌었다고 알려 올 때(실시간) 또는 1분마다 서버본을 다시 읽는다.
 */
import { safeDoc } from '../core/safeDoc';
import { isRealEdit } from '../core/realEdit';
import { TitleArea } from './TitleArea';
import { keyLabel } from '../desktop/platform';
import { useEditor, EditorContent } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Bold, CheckSquare, History, MessageSquare, MessageSquarePlus, Code, Italic, List, ListOrdered, Paperclip, Quote, Redo2, Strikethrough, Table as TableIcon, Underline as UnderlineIcon, Undo2 } from 'lucide-react';
import { makePatch, type SaveResult, type SharedNoteView } from '../core/sharing';
import { noteExtensions, notifyMention, peopleFinder, pickFiles, Sep, TB } from './Editor';
import { getSession } from '../db/server';
import { insertFiles } from './fileNodes';
import { remoteFileSource } from './fileSource';
import { TableBar } from './TableBar';
import type { FileScope } from '../core/fileApi';
import { commentApi, fileApi, openLive } from '../db/server';
import { ReactionButton, useQuoteReactions } from './reactions';
import { useDialogs } from './dialogs';
import { relTime } from './view';
import { HistoryDialog } from './HistoryDialog';
import { CommentsPanel, selectedQuote, useComments } from './CommentsPanel';
import { PeerAvatars, usePresence } from './presence';
import { autoTitle, normalizeDiary } from '../core/diary';
import { DiaryLine } from './diary/DiaryLine';

const SAVE_DELAY = 800;
/** 보기 전용 말풍선: 글을 골랐을 때 (함수가 바뀌면 말풍선이 다시 만들어지므로 밖에 둔다) */
const readOnlyBubble = ({ state }: { state: { selection: { empty: boolean } } }) => !state.selection.empty;
const REFRESH = 60_000;

type Status = 'saved' | 'saving' | 'error';

export function RemoteNoteEditor({
  note: initial, editable, save, reload, header, files, history, comments: where,
}: {
  /** 노트 기록을 볼 수 있으면 (로그인해서 공유받은 노트) */
  history?: { owner: string; guid: string };
  /** 댓글을 볼 수 있으면 (로그인해서 공유받은 노트) */
  comments?: { owner: string; guid: string };
  note: SharedNoteView;
  /** 첨부를 읽고 올릴 곳 (공유받은 노트 / 링크) */
  files: FileScope;
  editable: boolean;
  save(patch: Record<string, unknown>, expectedUsn: number): Promise<SaveResult>;
  reload(): Promise<SharedNoteView | null>;
  header?: ReactNode;
}) {
  const { toast } = useDialogs();
  const [note, setNote] = useState(initial);
  const [title, setTitle] = useState(initial.title);
  const diary = useMemo(() => normalizeDiary(note.diary), [note.diary]);
  const [status, setStatus] = useState<Status>('saved');
  const usn = useRef(initial.usn);
  const pending = useRef<{ title?: string; content?: unknown }>({});
  const timer = useRef<number | undefined>(undefined);
  const busy = useRef(false);
  const failed = useRef(false);

  const [source] = useState(() => remoteFileSource(fileApi, files, editable));
  const [showHistory, setShowHistory] = useState(false);
  const onFileError = (m: string) => toast(m);
  const [comments, setComments] = useState<null | { text: string | null; key: number }>(null);
  const cm = useComments(where?.owner ?? null, where?.guid ?? initial.guid, !!where);
  const cmLive = useRef(cm.onLive);
  cmLive.current = cm.onLive;

  // 편집기가 지금 보여 주는 저장본. 진짜로 고치면 null. 편집기가 모양만 다듬은 것과 저장본의 차이로 본문을 다시 넣으면 커서가 튄다
  const shown = useRef<string | null>(JSON.stringify(note.content));
  const editor = useEditor({
    extensions: noteExtensions(editable ? '내용을 입력하세요. @ 로 사람 언급' : '', { source, onError: onFileError }, where ? {
      // 공유받은 노트: 같은 노트를 볼 수 있는 사람을 @로 언급 (노트 링크는 주인의 노트라 열 수 없어 칩만 보인다)
      findPeople: peopleFinder(() => where.owner, where.guid, () => getSession()?.user.email ?? null),
      peopleEmpty: '이 노트를 볼 수 있는 다른 사람이 없습니다',
      onMention: (p) => notifyMention(where.owner, where.guid, p, onFileError),
      openNote: () => onFileError('다른 사람의 노트로 가는 링크라 열 수 없습니다.'),
    } : {}),
    content: safeDoc(initial.content) as object,
    editable,
    shouldRerenderOnTransaction: true,
    editorProps: { attributes: { class: 'sn-prose', 'aria-label': '노트 본문' } },
    onUpdate: ({ editor: ed, transaction }) => { if (isRealEdit(transaction)) { shown.current = null; schedule({ content: ed.getJSON() }); } },
  });

  // 같은 노트를 연 사람들의 커서 이름표 (로그인해서 공유받은 노트만)
  const peers = usePresence(editor, files.kind === 'shared' ? { owner: files.owner, guid: files.guid } : null);

  // 이모지 반응 (공유받은 노트에도 — 보기 권한이어도 단다)
  const react = async (emoji: string, quote: string | null) => {
    if (!where) return;
    if (!quote) { toast('반응을 달 글을 먼저 골라 주세요.'); return; }
    try { await commentApi.react(where.owner, where.guid, emoji, { quote }); await cm.reload(); } catch (e) { toast(e instanceof Error ? e.message : String(e)); }
  };
  useQuoteReactions(where ? editor : null, cm.data?.reactions, (q, e) => void react(e, q));

  // 타이머 콜백은 첫 렌더의 클로저로 불리므로 에디터는 ref로 본다
  const edRef = useRef(editor);
  edRef.current = editor;

  const apply = (n: SharedNoteView) => {
    const editor = edRef.current;
    usn.current = n.usn;
    setNote(n);
    setTitle(n.title);
    const saved = JSON.stringify(n.content);
    if (editor && shown.current !== saved) {
      if (JSON.stringify(editor.getJSON()) !== saved) editor.commands.setContent(safeDoc(n.content) as object, { emitUpdate: false });
      shown.current = saved;
    }
  };

  const flush = async () => {
    clearTimeout(timer.current);
    if (busy.current) { timer.current = window.setTimeout(flush, 200); return; }
    const change = pending.current;
    if (change.title === undefined && change.content === undefined) return;
    pending.current = {};
    busy.current = true;
    try {
      const r = await save(makePatch(change), usn.current);
      failed.current = false;
      if (r.ok) {
        usn.current = r.usn;
        setStatus(Object.keys(pending.current).length ? 'saving' : 'saved');
      } else {
        apply(r.note);
        setStatus('saved');
        toast('다른 사람이 먼저 고쳐서 최신 내용으로 바꿨습니다.', {
          label: '내 변경 다시 적용',
          run: () => {
            if (change.title !== undefined) setTitle(change.title);
            shown.current = null;
            if (change.content !== undefined) edRef.current?.commands.setContent(safeDoc(change.content) as object, { emitUpdate: false });
            schedule(change);
          },
        });
      }
    } catch (e) {
      pending.current = { ...change, ...pending.current };
      setStatus('error');
      // 권한이 없어졌거나 노트·링크가 사라졌으면 다시 시도하지 않는다
      // (403: 권한 없음·받은 적 없는 첨부, 404: 노트·링크 없음) — 편집 내용은 남겨 두고, 다음에 고칠 때 다시 저장한다
      const status = (e as { status?: number }).status;
      if (status !== 403 && status !== 404) timer.current = window.setTimeout(flush, 5000);
      if (!failed.current) toast(`저장하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
      failed.current = true;
    } finally {
      busy.current = false;
    }
  };

  const schedule = (change: { title?: string; content?: unknown }) => {
    pending.current = { ...pending.current, ...change };
    setStatus('saving');
    clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, SAVE_DELAY);
  };

  // 떠날 때 저장
  useEffect(() => {
    const onHide = () => void flush();
    window.addEventListener('beforeunload', onHide);
    return () => {
      window.removeEventListener('beforeunload', onHide);
      void flush();
    };
  }, []);

  // 다른 사람이 고친 내용 받아 오기: 서버 알림을 받으면 바로, 알림이 끊겼을 때를 대비해 1분마다도
  const pull = async () => {
    if (busy.current || Object.keys(pending.current).length) return;
    try {
      const n = await reload();
      if (n && n.usn !== usn.current && !Object.keys(pending.current).length) apply(n);
    } catch {
      /* 다음에 다시 */
    }
  };
  const pullRef = useRef(pull);
  pullRef.current = pull;
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) void pullRef.current(); }, REFRESH);
    const path = files.kind === 'shared'
      ? `/api/notes/${encodeURIComponent(files.owner)}/${encodeURIComponent(files.guid)}/events`
      : files.kind === 'public' ? `/api/public/${encodeURIComponent(files.token)}/events` : null;
    const stop = path
      ? openLive(path, (d) => {
          if (typeof d.usn === 'number' && d.usn !== usn.current) void pullRef.current();
          cmLive.current(d);
        })
      : () => {};
    return () => {
      clearInterval(t);
      stop();
    };
  }, [editor]);

  return (
    <div className="relative flex min-w-0 flex-1 flex-col">
      {header}
      {editor && editable && (
        <div className="flex h-10 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-line px-3" role="toolbar" aria-label="서식">
          <TB label="실행 취소" onClick={() => editor.chain().focus().undo().run()}><Undo2 size={16} /></TB>
          <TB label="다시 실행" onClick={() => editor.chain().focus().redo().run()}><Redo2 size={16} /></TB>
          <Sep />
          <TB label={`굵게 (${keyLabel('⌘B', 'Ctrl+B')})`} active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}><Bold size={16} /></TB>
          <TB label={`기울임 (${keyLabel('⌘I', 'Ctrl+I')})`} active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic size={16} /></TB>
          <TB label={`밑줄 (${keyLabel('⌘U', 'Ctrl+U')})`} active={editor.isActive('underline')} onClick={() => editor.chain().focus().toggleUnderline().run()}><UnderlineIcon size={16} /></TB>
          <TB label="취소선" active={editor.isActive('strike')} onClick={() => editor.chain().focus().toggleStrike().run()}><Strikethrough size={16} /></TB>
          <Sep />
          <TB label="글머리 목록" active={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()}><List size={16} /></TB>
          <TB label="번호 목록" active={editor.isActive('orderedList')} onClick={() => editor.chain().focus().toggleOrderedList().run()}><ListOrdered size={16} /></TB>
          <TB label="체크리스트" active={editor.isActive('taskList')} onClick={() => editor.chain().focus().toggleTaskList().run()}><CheckSquare size={16} /></TB>
          <Sep />
          <TB label="인용" active={editor.isActive('blockquote')} onClick={() => editor.chain().focus().toggleBlockquote().run()}><Quote size={16} /></TB>
          <TB label="코드 블록" active={editor.isActive('codeBlock')} onClick={() => editor.chain().focus().toggleCodeBlock().run()}><Code size={16} /></TB>
          <Sep />
          <TB label="표 넣기" active={editor.isActive('table')} onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}><TableIcon size={16} /></TB>
          <TB label="이미지·파일 첨부" onClick={() => pickFiles((fs) => void insertFiles(editor, fs, source, onFileError))}><Paperclip size={16} /></TB>
        </div>
      )}
      {editor && editable && editor.isActive('table') && <TableBar editor={editor} />}
      <div className="relative flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[840px] px-[86px] pb-24 pt-6 max-lg:px-6">
          <div className="mb-1 flex items-center gap-2 text-[13px] text-ink-2">
            <span className="min-w-0 flex-1">{relTime(note.updated)} 수정{note.lastEditedBy ? ` · ${note.lastEditedBy}` : ''}</span>
            <PeerAvatars peers={peers} />
          </div>
          <TitleArea
            value={title}
            readOnly={!editable}
            placeholder={diary ? autoTitle(diary) : '제목'}
            onChange={(e) => {
              const v = e.target.value.replace(/\n/g, '');
              setTitle(v);
              schedule({ title: v });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                editor?.view.focus();
                editor?.commands.setTextSelection(1);
              }
            }}
          />
          {diary && <DiaryLine d={diary} className="-mt-1 mb-4" />}
          <EditorContent editor={editor} />
        </div>
      </div>
      {editor && (editable || where) && (
        <BubbleMenu
          editor={editor}
          // 보기 전용 에디터는 포커스를 받지 못하므로 글을 골랐으면 띄운다 (댓글만)
          shouldShow={editable ? undefined : readOnlyBubble}
          className="flex items-center gap-0.5 rounded-lg bg-editor p-0.5 shadow-pop ring-1 ring-line">
          {editable && (
            <>
              <TB label="굵게" active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}><Bold size={15} /></TB>
              <TB label="기울임" active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic size={15} /></TB>
              <TB label="취소선" active={editor.isActive('strike')} onClick={() => editor.chain().focus().toggleStrike().run()}><Strikethrough size={15} /></TB>
              <TB label="인라인 코드" active={editor.isActive('code')} onClick={() => editor.chain().focus().toggleCode().run()}><Code size={15} /></TB>
            </>
          )}
          {where && <TB label="댓글" onClick={() => setComments({ text: selectedQuote(editor), key: Date.now() })}><MessageSquarePlus size={15} /></TB>}
          {where && <ReactionButton label="반응" capture={() => selectedQuote(editor)} onPick={(e, q) => void react(e, q)} />}
        </BubbleMenu>
      )}
      {comments && where && (
        <div className="pointer-events-none absolute inset-x-0 bottom-12 top-14 z-30">
          <div className="pointer-events-auto">
            <CommentsPanel owner={where.owner} guid={where.guid} editor={editor} state={cm} draftQuote={comments} onClose={() => setComments(null)} />
          </div>
        </div>
      )}
      <footer className="flex h-10 shrink-0 items-center justify-end gap-3 border-t border-line px-4 text-[13px] text-ink-3">
        {history && (
          <button onClick={() => { void flush(); setShowHistory(true); }} className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-ink-2 hover:bg-surface ${where ? '' : 'mr-auto'}`}>
            <History size={14} /> 노트 기록
          </button>
        )}
        {where && (
          <button
            onClick={() => setComments((c) => (c ? null : { text: null, key: Date.now() }))}
            aria-pressed={!!comments}
            title="댓글 보기"
            aria-label={cm.open > 0 ? `열린 댓글 ${cm.open}개` : '댓글 보기'}
            className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-surface ${comments ? 'text-primary' : 'text-ink-2'} mr-auto`}
          >
            <MessageSquare size={14} /> {cm.open > 0 ? cm.open : '댓글'}
          </button>
        )}
        <span role="status">{!editable ? '보기 전용' : status === 'saving' ? '저장 중…' : status === 'error' ? '저장 실패 · 다시 시도합니다' : '저장됨'}</span>
      </footer>
      {showHistory && history && (
        <HistoryDialog
          owner={history.owner}
          guid={history.guid}
          source={source}
          canRestore={editable}
          onClose={() => setShowHistory(false)}
          onRestore={(v) => {
            setTitle(v.title);
            shown.current = null;
            edRef.current?.commands.setContent(safeDoc(v.content ?? { type: 'doc', content: [] }) as object, { emitUpdate: false });
            schedule({ title: v.title, content: v.content });
          }}
        />
      )}
    </div>
  );
}
