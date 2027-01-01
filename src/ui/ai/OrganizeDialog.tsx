/**
 * AI 정리 비서: 지금 목록의 노트(최대 30개)를 읽고 노트북·태그·제목을 제안한다.
 * 바로 바꾸지 않고, 사용자가 고른 제안만 적용한다(적용 뒤에도 노트북·태그 메뉴나 실행 취소로 되돌릴 수 있음).
 */
import { focusDialog } from '../focusDialog';
import { useEffect, useState } from 'react';
import { ArrowRight, Book, Check, Hash, Loader2, Sparkles, X } from 'lucide-react';
import { ORGANIZE_MAX, type OrganizeSuggestion } from '../../core/ai';
import { db } from '../../db/db';
import { repo } from '../../db/repo';
import { aiApi } from '../../db/server';
import { useDialogs } from '../dialogs';
import { useAi } from './AiContext';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function OrganizeDialog({ guids, onClose }: { guids: string[]; onClose(): void }) {
  const { toast } = useDialogs();
  const { refresh } = useAi();
  const [list, setList] = useState<OrganizeSuggestion[] | null>(null);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [skipped, setSkipped] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      // 서버에 올라간 노트만 AI가 읽을 수 있다
      const notes = (await db.notes.bulkGet(guids.slice(0, ORGANIZE_MAX))).filter((n) => n?.active);
      const up = notes.filter((n) => n!.usn > 0).map((n) => n!.guid);
      setSkipped(notes.length - up.length);
      if (!up.length) throw new Error('아직 서버에 올라간 노트가 없습니다. 동기화가 끝난 뒤 다시 시도하세요.');
      const r = await aiApi.organize(up);
      if (!live) return;
      setList(r.suggestions);
      setPick(new Set(r.suggestions.map((s) => s.guid)));
    })().catch((e) => live && setError(errText(e))).finally(() => refresh());
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const apply = async () => {
    if (!list) return;
    setBusy(true);
    try {
      const made = new Map<string, string>();
      let n = 0;
      for (const s of list.filter((x) => pick.has(x.guid))) {
        const note = await db.notes.get(s.guid);
        if (!note) continue;
        if (s.notebook) {
          const key = s.notebook.name.toLocaleLowerCase();
          let nb = s.notebook.guid && (await db.notebooks.get(s.notebook.guid)) ? s.notebook.guid : made.get(key);
          if (!nb) {
            const same = (await db.notebooks.toArray()).find((x) => x.name.toLocaleLowerCase() === key);
            nb = same?.guid ?? (await repo.createNotebook(s.notebook.name)).guid;
            made.set(key, nb);
          }
          if (nb !== note.notebookGuid) await repo.moveNote(s.guid, nb);
        }
        for (const t of s.tags) await repo.addTagToNote(s.guid, t.name);
        if (s.newTitle) await repo.updateNoteTitle(s.guid, s.newTitle);
        n++;
      }
      toast(`노트 ${n}개를 정리했습니다.`);
      onClose();
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const toggle = (g: string) => setPick((p) => { const q = new Set(p); if (q.has(g)) q.delete(g); else q.add(g); return q; });

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/20 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div
        role="dialog"
        ref={focusDialog}
        tabIndex={-1}
        aria-label="AI 정리 비서"
        className="outline-none flex max-h-[min(720px,calc(100vh-48px))] w-[560px] max-w-[calc(100vw-32px)] flex-col rounded-2xl border border-line bg-app shadow-modal"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <div className="flex items-start gap-3 px-6 pb-3 pt-5">
          <Sparkles size={18} className="mt-1 text-primary" />
          <div className="min-w-0 flex-1">
            <h2 className="text-[20px] font-semibold text-ink">AI 정리 비서</h2>
            <p className="text-[13px] text-ink-2">이 목록의 노트 {Math.min(guids.length, ORGANIZE_MAX)}개를 읽고 노트북·태그·제목을 제안합니다. 고른 것만 바뀝니다.</p>
          </div>
          <button onClick={onClose} aria-label="닫기" className="rounded-full p-1 text-ink-2 hover:bg-surface"><X size={18} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6">
          {error ? (
            <p className="py-6 text-[14px] text-danger" role="alert">{error}</p>
          ) : !list ? (
            <div className="flex items-center gap-2 py-10 text-[14px] text-ink-2"><Loader2 size={18} className="animate-spin" /> 노트를 읽고 정리할 곳을 찾는 중…</div>
          ) : !list.length ? (
            <p className="py-6 text-[14px] text-ink-2">바꿀 것이 없습니다. 이미 잘 정리돼 있어요.</p>
          ) : (
            <ul className="divide-y divide-line">
              {list.map((s) => (
                <li key={s.guid}>
                  <label className="flex cursor-pointer gap-3 py-3">
                    <input type="checkbox" checked={pick.has(s.guid)} onChange={() => toggle(s.guid)} className="mt-1 h-4 w-4 accent-[var(--color-primary)]" aria-label={`${s.title || '제목 없음'} 제안 적용`} />
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-1.5 text-[14px] font-medium text-ink">
                        <span className="truncate">{s.title || '제목 없음'}</span>
                        {s.newTitle && <><ArrowRight size={13} className="shrink-0 text-ink-3" /><span className="truncate text-accent">{s.newTitle}</span></>}
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1.5 text-[12px]">
                        {s.notebook && (
                          <span className="flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-ink"><Book size={12} /> {s.notebook.name}{!s.notebook.guid && <span className="text-ink-3"> · 새 노트북</span>}</span>
                        )}
                        {s.tags.map((t) => (
                          <span key={t.name} className="flex items-center gap-0.5 rounded-full bg-surface px-2 py-0.5 text-ink"><Hash size={11} />{t.name}{!t.guid && <span className="text-ink-3"> · 새 태그</span>}</span>
                        ))}
                      </div>
                      {s.reason && <p className="mt-1 text-[12px] text-ink-3">{s.reason}</p>}
                    </div>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {skipped > 0 && <p className="pb-2 text-[12px] text-ink-3">서버에 아직 올라가지 않은 노트 {skipped}개는 빼고 읽었습니다.</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-6 py-3">
          <button onClick={onClose} className="h-9 rounded-full px-4 text-[14px] text-ink-2 hover:bg-surface">닫기</button>
          {!!list?.length && (
            <button onClick={() => void apply()} disabled={busy || !pick.size} className="flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-[14px] font-semibold text-on-primary disabled:opacity-50">
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />} 고른 {pick.size}개 적용
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
