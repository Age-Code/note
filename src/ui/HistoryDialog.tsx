/**
 * 노트 기록 창: 서버에 남은 이전 버전 목록(최신 순), 고른 버전 미리보기, '이 버전으로 되돌리기'.
 * 되돌리기는 지금 노트를 그 버전의 제목·본문으로 바꿔 평소처럼 저장한다(되돌리기 전 내용도 기록에 남는다).
 */
import { focusDialog } from './focusDialog';
import { safeDoc } from '../core/safeDoc';
import { useEditor, EditorContent } from '@tiptap/react';
import { useEffect, useState } from 'react';
import { History, Loader2, RotateCcw, X } from 'lucide-react';
import type { Version, VersionItem } from '../core/history';
import { historyApi } from '../db/server';
import { noteExtensions } from './Editor';
import type { FileSource } from './fileSource';
import { useDialogs } from './dialogs';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const when = (ms: number) => new Date(ms).toLocaleString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export function HistoryDialog({ owner, guid, source, canRestore, onRestore, onClose }: {
  owner: string;
  guid: string;
  source: FileSource | null;
  canRestore: boolean;
  onRestore(v: Version): void;
  onClose(): void;
}) {
  const { confirm, toast } = useDialogs();
  const [items, setItems] = useState<VersionItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<number | null>(null);
  const [version, setVersion] = useState<Version | null>(null);

  useEffect(() => {
    historyApi.list(owner, guid).then((l) => { setItems(l); setPick(l[0]?.id ?? null); }, (e) => {
      // 아직 서버에 올라가지 않은 새 노트는 기록이 없다
      if ((e as { status?: number }).status === 403) setItems([]);
      else setError(errText(e));
    });
  }, [owner, guid]);

  const editor = useEditor({ extensions: noteExtensions('', { source, onError: () => {} }), editable: false, editorProps: { attributes: { class: 'sn-prose', 'aria-label': '이전 버전 본문' } } });

  useEffect(() => {
    if (pick == null) return;
    let live = true;
    setVersion(null);
    historyApi.get(owner, guid, pick).then((v) => {
      if (!live) return;
      setVersion(v);
      editor?.commands.setContent(safeDoc(v.content ?? { type: 'doc', content: [] }) as object, { emitUpdate: false });
    }, (e) => live && toast(errText(e)));
    return () => { live = false; };
  }, [pick, editor]);

  const restore = async () => {
    if (!version) return;
    const ok = await confirm({ title: '이 버전으로 되돌리기', body: `${when(version.updated ?? version.savedAt)} 버전으로 바꿉니다. 지금 내용은 노트 기록에 남아 다시 되돌릴 수 있습니다.`, confirmText: '되돌리기' });
    if (!ok) return;
    onRestore(version);
    onClose();
    toast('이전 버전으로 되돌렸습니다.');
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/20 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div
        role="dialog"
        ref={focusDialog}
        tabIndex={-1}
        aria-label="노트 기록"
        className="outline-none flex h-[640px] max-h-[calc(100vh-48px)] w-[960px] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-2xl border border-line bg-app shadow-modal"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <div className="flex items-center gap-3 border-b border-line px-6 py-4">
          <History size={18} className="text-ink-2" />
          <h2 className="flex-1 text-[18px] font-semibold text-ink">노트 기록</h2>
          <button onClick={onClose} aria-label="닫기" className="rounded-full p-1 text-ink-2 hover:bg-surface"><X size={18} /></button>
        </div>
        {error ? (
          <p className="p-6 text-[14px] text-danger">{error}</p>
        ) : !items ? (
          <div className="flex flex-1 items-center justify-center text-ink-2"><Loader2 size={20} className="animate-spin" /></div>
        ) : items.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-8 text-center">
            <p className="text-[15px] font-semibold text-ink">아직 이전 버전이 없습니다</p>
            <p className="max-w-[420px] text-[13px] leading-5 text-ink-2">노트를 고쳐 서버와 동기화하면, 고치기 전 내용이 10분 간격으로 여기에 남습니다.</p>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1">
            <ul className="w-[260px] shrink-0 overflow-y-auto border-r border-line py-2" aria-label="이전 버전 목록">
              {items.map((v) => (
                <li key={v.id}>
                  <button
                    onClick={() => setPick(v.id)}
                    aria-current={pick === v.id}
                    className={`block w-full px-5 py-2.5 text-left ${pick === v.id ? 'bg-surface' : 'hover:bg-surface/50'}`}
                  >
                    <div className="text-[13px] font-semibold text-ink">{when(v.updated ?? v.savedAt)}</div>
                    <div className="mt-0.5 truncate text-[12px] text-ink-2">{v.title || '제목 없음'} · {v.contentLength.toLocaleString('ko-KR')}자</div>
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex min-w-0 flex-1 flex-col bg-editor">
              <div className="flex-1 overflow-y-auto px-10 pb-10 pt-6">
                {!version && <div className="flex justify-center py-10 text-ink-2"><Loader2 size={18} className="animate-spin" /></div>}
                <div className={version ? '' : 'hidden'}>
                  <h3 className="mb-3 text-[26px] font-semibold leading-9 text-ink">{version?.title || '제목 없음'}</h3>
                  <EditorContent editor={editor} />
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
                <span className="mr-auto text-[12px] text-ink-3">미리보기 · 고칠 수 없습니다</span>
                {canRestore && (
                  <button onClick={restore} disabled={!version} className="flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-[13px] font-semibold text-on-primary disabled:opacity-50">
                    <RotateCcw size={14} /> 이 버전으로 되돌리기
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
