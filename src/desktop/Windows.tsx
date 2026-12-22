/**
 * 데스크톱 앱의 보조 창: 빠른 메모(전역 단축키·트레이), 별도 노트 창.
 * 이 창들은 동기화를 돌리지 않고 로컬 DB에만 쓰며, 메인 창에 알려 메인 창이 올린다.
 */
import { noteTitle } from '../core/diary';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { db } from '../db/db';
import { repo } from '../db/repo';
import { broadcastLocalWrites } from '../db/syncController';
import { NoteEditor } from '../ui/Editor';
import { PlannerProvider } from '../ui/planner/Planner';
import { useDialogs } from '../ui/dialogs';
import { closeWindow, hideWindow, onDesktopEvent, setWindowTitle } from './bridge';
import { keyLabel } from './platform';
import { quickNoteParts } from './quickNote';

function useSecondaryWindow() {
  useEffect(() => broadcastLocalWrites(db), []);
}

/** 별도 노트 창: 노트 하나만 크게 */
export function NoteWindow({ guid }: { guid: string }) {
  useSecondaryWindow();
  const note = useLiveQuery(async () => (await db.notes.get(guid)) ?? null, [guid]);
  useEffect(() => {
    if (note) void setWindowTitle(`${noteTitle(note)} - note`);
  }, [note?.title]);
  if (note === undefined) return <div className="flex h-full items-center justify-center bg-editor text-ink-2"><Loader2 size={20} className="animate-spin" /></div>;
  if (note === null) return <div className="flex h-full items-center justify-center bg-editor text-[14px] text-ink-3">이 노트는 지워졌습니다.</div>;
  return (
    // 작업·일정 창은 이 창 안에서 연다 (다른 노트를 열라는 요청은 이 창이 그 노트만 보여 주므로 무시)
    <PlannerProvider openNote={() => undefined}>
      <div className="flex h-full bg-editor">
        <NoteEditor guid={guid} focusTitle={!note.title && Date.now() - note.created < 30_000} onClosed={() => void closeWindow()} />
      </div>
    </PlannerProvider>
  );
}

/** 빠른 메모: 제목(선택)과 내용을 적고 저장하면 기본 노트북에 새 노트로. 창은 숨겨 두었다가 다시 쓴다. */
export function QuickNoteWindow() {
  useSecondaryWindow();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const { toast } = useDialogs();
  const defaultNb = useLiveQuery(() => db.notebooks.filter((n) => n.isDefault).first(), []);

  useEffect(() => {
    bodyRef.current?.focus();
    return onDesktopEvent('quick-shown', () => bodyRef.current?.focus());
  }, []);

  const save = async () => {
    const parts = quickNoteParts(title, body);
    if (!parts || busy) return;
    setBusy(true);
    try {
      await repo.createNote(undefined, { title: parts.title, content: parts.content, attributes: { source: 'desktop.quick' } });
      setTitle('');
      setBody('');
      await hideWindow();
    } catch (e) {
      toast(`저장하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); void save(); }
    else if (e.key === 'Escape') { e.preventDefault(); void hideWindow(); }
  };

  return (
    <div className="flex h-full flex-col gap-2 bg-editor p-3" onKeyDown={onKey}>
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="제목 (비우면 첫 줄)"
        aria-label="제목"
        className="h-9 rounded-lg border border-line bg-panel px-3 text-[14px] font-semibold text-ink outline-none focus:border-accent"
      />
      <textarea
        ref={bodyRef}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="떠오른 것을 적으세요"
        aria-label="내용"
        className="min-h-0 flex-1 resize-none rounded-lg border border-line bg-panel p-3 text-[14px] leading-6 text-body outline-none focus:border-accent"
      />
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[11px] text-ink-3">
          {defaultNb ? `'${defaultNb.name}'에 저장` : '기본 노트북에 저장'} · {keyLabel('⌘↩', 'Ctrl+Enter')} 저장 · Esc 닫기
        </span>
        <button onClick={() => void hideWindow()} className="h-8 rounded-full px-3 text-[13px] text-ink-2 hover:bg-surface">닫기</button>
        <button
          onClick={() => void save()}
          disabled={busy || !quickNoteParts(title, body)}
          className="h-8 rounded-full bg-primary px-4 text-[13px] font-semibold text-on-primary disabled:opacity-40"
        >
          저장
        </button>
      </div>
    </div>
  );
}
