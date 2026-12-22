/**
 * 노트 여러 개를 골랐을 때 편집기 자리에 보이는 칸 (Evernote: Ctrl/⌘·Shift+클릭으로 여러 노트를 고르면
 * 노트 묶음 그림과 'N개 선택됨', 그리고 한꺼번에 할 동작 — 합치기·이동·태그·바로가기·내보내기·휴지통).
 */
import { noteTitle } from '../core/diary';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowDown, ArrowUp, Combine, FileDown, FolderInput, Star, Tag as TagIcon, Trash2, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { db } from '../db/db';
import { exportNotesToEnex } from '../db/enexIO';
import { repo } from '../db/repo';
import type { Note } from '../core/types';
import { useDialogs, useSafe } from './dialogs';
import { clearMulti, setMulti } from './multiSelect';
import { NotebookPickDialog } from './NoteTools';

export function MultiNotesPane({ guids, onOpen }: { guids: string[]; onOpen(guid: string | null): void }) {
  const data = useLiveQuery(async () => ({
    notes: (await db.notes.bulkGet(guids)).filter((n): n is Note => !!n && n.active),
    notebooks: await db.notebooks.toArray(),
    shortcuts: await repo.getShortcuts(),
  }), [guids.join(',')]);
  const { prompt, confirm, toast } = useDialogs();
  const safe = useSafe();
  const [move, setMove] = useState(false);
  const [merge, setMerge] = useState(false);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !move && !merge && !document.querySelector('[role="dialog"]')) clearMulti(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [move, merge]);
  if (!data) return null;
  const notes = data.notes;
  const n = notes.length;
  const ids = notes.map((x) => x.guid);
  const allShortcut = ids.every((g) => data.shortcuts.some((s) => s.kind === 'note' && s.id === g));

  const act = (icon: ReactNode, label: string, run: () => unknown, danger = false) => (
    <button onClick={() => void run()}
      className={`flex h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-[14px] font-medium ring-1 ring-line hover:bg-surface [&_svg]:h-[18px] [&_svg]:w-[18px] ${danger ? 'text-danger' : 'text-ink'}`}>
      <span className={danger ? '' : 'text-ink-2'} aria-hidden>{icon}</span>{label}
    </button>
  );

  return (
    <section className="flex h-full w-full flex-col items-center overflow-y-auto px-6 pb-10 pt-[12vh]" aria-label={`노트 ${n}개 선택됨`}>
      {/* 고른 노트를 겹쳐 놓은 그림 */}
      <div className="relative mb-7 h-[150px] w-[220px]" aria-hidden>
        {notes.slice(0, 3).reverse().map((x, i, arr) => {
          const k = arr.length - 1 - i; // 0이 맨 앞
          return (
            <div key={x.guid} className="absolute inset-x-0 top-0 h-[132px] rounded-xl bg-editor p-4 shadow-pop ring-1 ring-line"
              style={{ transform: `translate(${k * 10}px, ${k * 9}px) rotate(${k * 2.5}deg)`, opacity: 1 - k * 0.18 }}>
              <div className="truncate text-[13px] font-semibold text-ink">{noteTitle(x)}</div>
              <div className="sn-ko mt-1.5 line-clamp-3 text-[12px] leading-[18px] text-ink-2">{x.contentText.slice(0, 160)}</div>
            </div>
          );
        })}
      </div>
      <h2 className="text-[20px] font-semibold text-ink">노트 {n}개 선택됨</h2>
      <button onClick={clearMulti} className="mt-1 text-[13px] text-ink-2 hover:text-ink hover:underline">선택 해제 (Esc)</button>
      <div className="mt-6 grid w-full max-w-[300px] gap-2">
        {act(<Combine />, '노트 합치기…', () => setMerge(true))}
        {act(<FolderInput />, '이동…', () => setMove(true))}
        {act(<TagIcon />, '태그 추가…', async () => {
          const t = await prompt({ title: `노트 ${n}개에 태그 추가`, label: '태그 이름', placeholder: '없으면 새로 만듭니다', required: true });
          if (!t) return;
          const ok = await safe(async () => { for (const g of ids) await repo.addTagToNote(g, t); return true; });
          if (ok) toast(`노트 ${n}개에 '${t}' 태그를 붙였습니다`);
        })}
        {act(<Star />, allShortcut ? '바로가기에서 빼기' : '바로가기에 추가', () => safe(async () => {
          for (const g of ids) {
            const has = data.shortcuts.some((s) => s.kind === 'note' && s.id === g);
            if (allShortcut ? has : !has) await repo.toggleShortcut({ kind: 'note', id: g });
          }
        }))}
        {act(<FileDown />, '내보내기 (.enex)', () => safe(async () => { await exportNotesToEnex(ids, `노트 ${n}개`); toast(`노트 ${n}개를 내보냈습니다`); }))}
        {act(<Trash2 />, '휴지통으로 이동', async () => {
          if (!(await confirm({ title: `노트 ${n}개를 휴지통으로 옮길까요?`, body: '휴지통에서 다시 되살릴 수 있습니다.', confirmText: '휴지통으로 이동', danger: true }))) return;
          await safe(async () => { for (const g of ids) await repo.trashNote(g); });
          clearMulti();
          onOpen(null);
          toast(`노트 ${n}개를 휴지통으로 옮겼습니다`, { label: '실행 취소', run: () => { void (async () => { for (const g of ids) await repo.restoreNote(g); setMulti(ids); })(); } });
        }, true)}
      </div>
      {move && (
        <NotebookPickDialog title={`노트 ${n}개 이동`} confirmText="이동" notebooks={data.notebooks}
          current={notes.every((x) => x.notebookGuid === notes[0].notebookGuid) ? notes[0].notebookGuid : undefined}
          onClose={() => setMove(false)}
          onPick={async (nb) => {
            setMove(false);
            await safe(async () => { for (const g of ids) await repo.moveNote(g, nb); });
            toast(`노트 ${n}개를 '${data.notebooks.find((x) => x.guid === nb)?.name ?? ''}'(으)로 옮겼습니다`);
          }} />
      )}
      {merge && <MergeDialog notes={notes} onClose={() => setMerge(false)} onDone={(g) => { setMerge(false); clearMulti(); onOpen(g); }} />}
    </section>
  );
}

/** 노트 합치기 창 (Evernote: 순서 바꾸기 + 고급 옵션 세 가지) */
function MergeDialog({ notes, onClose, onDone }: { notes: Note[]; onClose(): void; onDone(guid: string): void }) {
  const [order, setOrder] = useState(notes.map((n) => n.guid));
  const [keep, setKeep] = useState(false);
  const [dividers, setDividers] = useState(true);
  const [titles, setTitles] = useState(false);
  const [busy, setBusy] = useState(false);
  const safe = useSafe();
  const { toast } = useDialogs();
  const byId = new Map(notes.map((n) => [n.guid, n]));
  const moveBy = (i: number, d: number) => setOrder((o) => { const c = [...o]; const j = i + d; if (j < 0 || j >= c.length) return o; [c[i], c[j]] = [c[j], c[i]]; return c; });
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [onClose]);
  const check = (v: boolean, set: (v: boolean) => void, label: string) => (
    <label className="flex items-center gap-2.5 py-1 text-[14px] text-ink">
      <input type="checkbox" checked={v} onChange={(e) => set(e.target.checked)} className="h-4 w-4 accent-[var(--color-primary)]" />{label}
    </label>
  );
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center sn-backdrop p-4 backdrop-blur-[2px]" role="dialog" aria-label="노트 합치기" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="flex max-h-[80vh] w-[480px] max-w-full flex-col rounded-xl bg-app p-6 shadow-pop ring-1 ring-line">
        <div className="mb-1 flex items-center">
          <h2 className="flex-1 text-[18px] font-semibold text-ink">노트 {notes.length}개 합치기</h2>
          <button aria-label="닫기" onClick={onClose} className="flex h-7 w-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface"><X size={18} /></button>
        </div>
        <p className="mb-3 text-[13px] text-ink-2">위에서부터 이 순서로 첫 노트에 이어 붙입니다.</p>
        <ol className="min-h-0 flex-1 overflow-y-auto rounded-lg ring-1 ring-line">
          {order.map((g, i) => (
            <li key={g} className="flex h-10 items-center gap-2 border-b border-line/60 px-3 last:border-0">
              <span className="w-5 text-[12px] text-ink-3">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate text-[14px] text-ink">{noteTitle(byId.get(g) ?? { title: '' })}</span>
              <button aria-label={`${i + 1}번 위로`} disabled={i === 0} onClick={() => moveBy(i, -1)} className="rounded p-1 text-ink-2 hover:bg-surface disabled:opacity-30"><ArrowUp size={14} /></button>
              <button aria-label={`${i + 1}번 아래로`} disabled={i === order.length - 1} onClick={() => moveBy(i, 1)} className="rounded p-1 text-ink-2 hover:bg-surface disabled:opacity-30"><ArrowDown size={14} /></button>
            </li>
          ))}
        </ol>
        <div className="mt-4">
          <div className="mb-1 text-[13px] font-semibold text-ink-2">고급 옵션</div>
          {check(keep, setKeep, '원본 노트 사본 남기기')}
          {check(dividers, setDividers, '합친 내용 사이에 구분선 넣기')}
          {check(titles, setTitles, '합친 내용에 노트 제목 넣기')}
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} className="h-9 rounded-lg px-4 text-[14px] font-medium text-ink ring-1 ring-line hover:bg-surface">취소</button>
          <button disabled={busy} onClick={async () => {
            setBusy(true);
            const m = await safe(() => repo.mergeNotes(order, { keepOriginals: keep, dividers, titles }));
            setBusy(false);
            if (m) { toast(keep ? '합친 새 노트를 만들었습니다' : `노트 ${order.length}개를 합쳤습니다 (나머지는 휴지통으로)`); onDone(m.guid); }
          }} className="h-9 rounded-lg bg-primary px-4 text-[14px] font-semibold text-on-primary disabled:opacity-50">노트 합치기</button>
        </div>
      </div>
    </div>
  );
}
