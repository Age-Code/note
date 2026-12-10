/**
 * 노트 댓글 창 (계획서 3단계 '댓글').
 * 내 노트(서버에 올라간 뒤)와 나와 공유된 노트에서 연다. 본문에서 글을 고르고 말풍선의 '댓글'을 누르면 그 글에 단다.
 * 댓글을 누르면 본문에서 그 글을 찾아 고른다. 다른 사람이 댓글을 달면 실시간 알림으로 바로 다시 읽는다.
 */
import type { Editor } from '@tiptap/react';
import { Check, MessageSquare, MoreHorizontal, RotateCcw, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError } from '../core/api';
import { commentReactions, findQuote, MAX_COMMENT, openCount, quoteOf, quoteReactions, textBlock, threads, type CommentList, type CommentThread, type NoteComment, type NoteReaction, type TextBlock } from '../core/comments';
import { ReactionButton, ReactionChips } from './reactions';
import { commentApi, openLive } from '../db/server';
import { useDialogs } from './dialogs';
import { Menu } from './Menu';
import { relTime } from './view';

export interface CommentsState {
  data: CommentList | null;
  error: string | null;
  reload(): Promise<void>;
  /** 열린 대화 수 */
  open: number;
}

/**
 * 댓글 목록을 읽는다. enabled가 아니면 아무것도 안 한다.
 * live면 노트 알림(/events)을 따로 받아 comments 값이 바뀔 때 다시 읽는다(창이 열렸거나 남과 함께 쓰는 노트).
 * 이미 알림을 받는 화면은 live 대신 onLive에 알림을 넘긴다.
 */
export function useComments(owner: string | null, guid: string, enabled: boolean, opts: { mine?: boolean; live?: boolean } = {}): CommentsState & { onLive(d: Record<string, unknown>): void } {
  const { mine = false, live = false } = opts;
  const [data, setData] = useState<CommentList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    if (!owner || !enabled) return;
    try {
      setData(await commentApi.list(owner, guid));
      setError(null);
    } catch (e) {
      if (mine && e instanceof ApiError && e.status === 403) setError('이 노트가 서버에 올라간 뒤에 댓글을 달 수 있습니다. 동기화를 기다려 주세요.');
      else setError(e instanceof Error ? e.message : String(e));
    }
  }, [owner, guid, enabled, mine]);
  const ok = data !== null;
  useEffect(() => {
    setData(null);
    void reload();
  }, [reload]);
  const last = useRef<unknown>(undefined);
  const onLive = useCallback((d: Record<string, unknown>) => {
    if (d.comments === undefined) return;
    if (last.current !== undefined && d.comments !== last.current) void reload();
    last.current = d.comments;
  }, [reload]);
  useEffect(() => {
    if (!owner || !enabled || !ok || !live) return;
    last.current = undefined;
    void reload(); // 알림을 받기 전 사이에 달린 댓글
    return openLive(`/api/notes/${encodeURIComponent(owner)}/${encodeURIComponent(guid)}/events`, onLive);
  }, [owner, guid, enabled, ok, live, onLive]);
  return { data, error, reload, onLive, open: data ? openCount(data.comments) : 0 };
}

/** 에디터에서 고른 글 → quote */
export function selectedQuote(editor: Editor): string | null {
  const { from, to } = editor.state.selection;
  if (from !== to) return quoteOf(editor.state.doc.textBetween(from, to, ' ', ' '));
  // 보기 전용 에디터에서 상태에 안 잡힌 선택
  const sel = window.getSelection();
  return sel && !sel.isCollapsed && editor.view.dom.contains(sel.anchorNode) ? quoteOf(sel.toString()) : null;
}

export function blocksOf(editor: Pick<Editor, 'state'>): TextBlock[] {
  const out: TextBlock[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const pieces: { text: string; pos: number }[] = [];
    node.forEach((child, off) => {
      if (child.isText) pieces.push({ text: child.text ?? '', pos: pos + 1 + off });
    });
    out.push(textBlock(pieces));
    return false;
  });
  return out;
}

export function CommentsPanel({
  owner, guid, editor, state, draftQuote, onClose,
}: {
  owner: string;
  guid: string;
  editor: Editor | null;
  state: CommentsState;
  /** 말풍선에서 고른 글 (새 댓글에 붙는다). key가 바뀌면 다시 받는다 */
  draftQuote: { text: string | null; key: number };
  onClose(): void;
}) {
  const { confirm, toast } = useDialogs();
  const [quote, setQuote] = useState<string | null>(draftQuote.text);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    setQuote(draftQuote.text);
    if (draftQuote.text) input.current?.focus();
  }, [draftQuote.key]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);

  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await f();
      await state.reload();
      return true;
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    const b = body.trim();
    if (!b || busy) return;
    if (await run(() => commentApi.add(owner, guid, b, { quote }))) {
      setBody('');
      setQuote(null);
    }
  };

  const show = (q: string) => {
    if (!editor) return;
    const r = findQuote(blocksOf(editor), q);
    if (!r) { toast('본문에서 이 글을 찾지 못했습니다. 지워졌거나 바뀌었을 수 있습니다.'); return; }
    editor.chain().focus().setTextSelection(r).scrollIntoView().run();
  };

  const data = state.data;
  const all = data ? threads(data.comments) : [];
  const open = all.filter((t) => !t.top.resolved);
  const resolved = all.filter((t) => t.top.resolved);
  const list = showResolved ? all : open;

  return (
    <div className="absolute right-4 top-3 z-30 flex max-h-[calc(100%-24px)] w-[360px] flex-col overflow-hidden rounded-xl bg-app shadow-pop ring-1 ring-line" role="dialog" aria-label="댓글">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <MessageSquare size={16} className="text-primary" />
        <span className="flex-1 text-[14px] font-semibold text-ink">댓글 {open.length ? <span className="text-ink-3">{open.length}</span> : null}</span>
        {resolved.length > 0 && (
          <button onClick={() => setShowResolved((v) => !v)} className="rounded-md px-2 py-1 text-[12px] text-ink-2 hover:bg-surface">
            {showResolved ? '해결된 대화 숨기기' : `해결된 대화 ${resolved.length}`}
          </button>
        )}
        <button aria-label="댓글 닫기" onClick={onClose} className="rounded-md p-1 text-ink-2 hover:bg-surface"><X size={16} /></button>
      </div>

      {state.error && !data ? (
        <div className="p-4 text-[13px] text-ink-2">{state.error}</div>
      ) : (
        <>
          <div className="border-b border-line p-3">
            {quote && (
              <div className="mb-2 flex items-start gap-1 rounded-md border-l-2 border-primary bg-surface px-2 py-1 text-[12px] text-ink-2">
                <span className="line-clamp-2 flex-1">{quote}</span>
                <button aria-label="고른 글 빼기" onClick={() => setQuote(null)} className="text-ink-3 hover:text-ink"><X size={12} /></button>
              </div>
            )}
            <textarea
              ref={input}
              value={body}
              maxLength={MAX_COMMENT}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit(); } }}
              rows={2}
              placeholder={quote ? '고른 글에 댓글 남기기' : '댓글 남기기 (본문에서 글을 고르면 그 글에 달 수 있어요)'}
              aria-label="새 댓글"
              className="w-full resize-none rounded-md border border-line bg-editor px-2.5 py-2 text-[13px] text-ink outline-none focus:border-primary"
            />
            <div className="mt-1.5 flex justify-end">
              <button disabled={!body.trim() || busy} onClick={() => void submit()} className="rounded-full bg-primary px-3.5 py-1 text-[13px] font-semibold text-on-primary disabled:opacity-40">
                남기기
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto">
            {!data && <div className="p-4 text-[13px] text-ink-3">불러오는 중…</div>}
            {data && list.length === 0 && (
              <div className="p-4 text-[13px] text-ink-3">{resolved.length ? '열린 대화가 없습니다.' : '아직 댓글이 없습니다.'}</div>
            )}
            {data && quoteReactions(data.reactions).length > 0 && (
              <div className="border-b border-line px-4 py-3" aria-label="글에 단 반응">
                <div className="mb-1 text-[12px] font-medium text-ink-2">글에 단 반응</div>
                {quoteReactions(data.reactions).map((g) => (
                  <div key={g.quote} className="mb-2 last:mb-0">
                    <button onClick={() => show(g.quote)} title="본문에서 보기" className="block w-full rounded-md border-l-2 border-line bg-surface px-2 py-1 text-left text-[12px] text-ink-2 hover:text-ink">
                      <span className="line-clamp-1">{g.quote}</span>
                    </button>
                    <ReactionChips chips={g.chips} onToggle={(e) => void run(() => commentApi.react(owner, guid, e, { quote: g.quote }))} onAdd={(e) => void run(() => commentApi.react(owner, guid, e, { quote: g.quote }))} />
                  </div>
                ))}
              </div>
            )}
            {data && list.map((t) => (
              <Thread
                key={t.top.id}
                reactions={data.reactions ?? []}
                t={t}
                owner={owner}
                guid={guid}
                canResolve={data.canResolve || t.top.mine}
                isOwner={data.role === 'owner'}
                busy={busy}
                run={run}
                confirm={confirm}
                onQuote={show}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Thread({
  t, reactions, owner, guid, canResolve, isOwner, busy, run, confirm, onQuote,
}: {
  t: CommentThread;
  reactions: NoteReaction[];
  owner: string;
  guid: string;
  canResolve: boolean;
  isOwner: boolean;
  busy: boolean;
  run(f: () => Promise<unknown>): Promise<boolean>;
  confirm: ReturnType<typeof useDialogs>['confirm'];
  onQuote(q: string): void;
}) {
  const [reply, setReply] = useState<string | null>(null);
  const top = t.top;
  const send = async () => {
    const b = (reply ?? '').trim();
    if (!b) return;
    if (await run(() => commentApi.add(owner, guid, b, { parentId: top.id }))) setReply(null);
  };
  return (
    <div className={`border-b border-line px-4 py-3 ${top.resolved ? 'opacity-70' : ''}`} data-comment-thread={top.id}>
      {top.quote && (
        <button onClick={() => onQuote(top.quote!)} title="본문에서 보기" className="mb-2 block w-full rounded-md border-l-2 border-primary bg-surface px-2 py-1 text-left text-[12px] text-ink-2 hover:text-ink">
          <span className="line-clamp-2">{top.quote}</span>
        </button>
      )}
      <Item c={top} reactions={reactions} owner={owner} guid={guid} isOwner={isOwner} run={run} confirm={confirm} first
        extra={canResolve && (
          <button
            disabled={busy}
            onClick={() => void run(() => commentApi.resolve(owner, guid, top.id, !top.resolved))}
            title={top.resolved ? '다시 열기' : '해결'}
            aria-label={top.resolved ? '다시 열기' : '해결'}
            className="rounded-md p-1 text-ink-2 hover:bg-surface hover:text-primary"
          >
            {top.resolved ? <RotateCcw size={14} /> : <Check size={14} />}
          </button>
        )}
      />
      {t.replies.map((r) => <Item key={r.id} c={r} reactions={reactions} owner={owner} guid={guid} isOwner={isOwner} run={run} confirm={confirm} />)}
      {top.resolved && <div className="mt-1 text-[12px] text-ink-3">해결됨{top.resolvedBy ? ` · ${top.resolvedBy}` : ''}</div>}
      {reply === null ? (
        <button onClick={() => setReply('')} className="mt-1.5 text-[12px] font-medium text-ink-2 hover:text-primary">답글</button>
      ) : (
        <div className="mt-2">
          <textarea
            autoFocus
            value={reply}
            maxLength={MAX_COMMENT}
            onChange={(e) => setReply(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); }
              if (e.key === 'Escape') { e.stopPropagation(); setReply(null); }
            }}
            rows={2}
            placeholder={top.resolved ? '답하면 대화가 다시 열립니다' : '답글 남기기'}
            aria-label="답글"
            className="w-full resize-none rounded-md border border-line bg-editor px-2.5 py-1.5 text-[13px] text-ink outline-none focus:border-primary"
          />
          <div className="mt-1 flex justify-end gap-1.5">
            <button onClick={() => setReply(null)} className="rounded-full px-3 py-1 text-[12px] text-ink-2 hover:bg-surface">취소</button>
            <button disabled={!reply.trim() || busy} onClick={() => void send()} className="rounded-full bg-primary px-3 py-1 text-[12px] font-semibold text-on-primary disabled:opacity-40">답글</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Item({
  c, reactions, owner, guid, isOwner, run, confirm, first, extra,
}: {
  c: NoteComment;
  reactions: NoteReaction[];
  owner: string;
  guid: string;
  isOwner: boolean;
  run(f: () => Promise<unknown>): Promise<boolean>;
  confirm: ReturnType<typeof useDialogs>['confirm'];
  first?: boolean;
  extra?: ReactNode;
}) {
  const [edit, setEdit] = useState<string | null>(null);
  const menu = [
    ...(c.mine ? [{ label: '고치기', onSelect: () => setEdit(c.body) }] : []),
    ...(c.mine || isOwner
      ? [{
          label: '지우기',
          danger: true,
          onSelect: async () => {
            if (await confirm({ title: '댓글을 지울까요?', body: first ? '답글도 함께 지워집니다.' : undefined, confirmText: '지우기', danger: true })) {
              await run(() => commentApi.remove(owner, guid, c.id));
            }
          },
        }]
      : []),
  ];
  const save = async () => {
    const b = (edit ?? '').trim();
    if (b && (await run(() => commentApi.edit(owner, guid, c.id, b)))) setEdit(null);
  };
  return (
    <div className={first ? '' : 'mt-2.5 border-l border-line pl-3'} data-comment={c.id}>
      <div className="flex items-center gap-1.5">
        <span className="truncate text-[12px] font-semibold text-ink">{c.mine ? '나' : c.authorEmail}</span>
        <span className="shrink-0 text-[11px] text-ink-3" title={new Date(c.created).toLocaleString('ko-KR')}>
          {relTime(c.created)}{c.updated > c.created + 1000 && !first ? ' · 고침' : ''}
        </span>
        <span className="flex-1" />
        <span className="text-ink-2"><ReactionButton label="반응 추가" size={14} onPick={(e) => void run(() => commentApi.react(owner, guid, e, { commentId: c.id }))} /></span>
        {extra}
        {menu.length > 0 && (
          <Menu items={menu} label="댓글 메뉴" trigger={<MoreHorizontal size={14} />} />
        )}
      </div>
      {edit === null ? (
        <>
          <div className="mt-0.5 whitespace-pre-wrap break-words text-[13px] leading-5 text-ink">{c.body}</div>
          <ReactionChips chips={commentReactions(reactions, c.id)} onToggle={(e) => void run(() => commentApi.react(owner, guid, e, { commentId: c.id }))} />
        </>
      ) : (
        <div className="mt-1">
          <textarea
            autoFocus
            value={edit}
            maxLength={MAX_COMMENT}
            onChange={(e) => setEdit(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save(); }
              if (e.key === 'Escape') { e.stopPropagation(); setEdit(null); }
            }}
            rows={2}
            aria-label="댓글 고치기"
            className="w-full resize-none rounded-md border border-line bg-editor px-2.5 py-1.5 text-[13px] text-ink outline-none focus:border-primary"
          />
          <div className="mt-1 flex justify-end gap-1.5">
            <button onClick={() => setEdit(null)} className="rounded-full px-3 py-1 text-[12px] text-ink-2 hover:bg-surface">취소</button>
            <button disabled={!edit.trim()} onClick={() => void save()} className="rounded-full bg-primary px-3 py-1 text-[12px] font-semibold text-on-primary disabled:opacity-40">저장</button>
          </div>
        </div>
      )}
    </div>
  );
}
