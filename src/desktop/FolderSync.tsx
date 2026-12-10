/**
 * 설정 › 폴더 동기화 (데스크톱). Evernote 캡처 13-설정-폴더동기화:
 * 제목·설명, [+ 폴더 연결], 폴더 | 노트북 표, 비었을 때 그림과 '첫 번째 폴더를 연결하세요', 오른쪽 아래 [변경 사항 적용].
 * 바꾼 것은 '변경 사항 적용'을 눌러야 저장되고 바로 한 번 훑는다.
 */
import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { FolderInput, Loader2, Plus, X } from 'lucide-react';
import { db } from '../db/db';
import { repo } from '../db/repo';
import { storeFile } from '../db/files';
import { useDialogs } from '../ui/dialogs';
import { folderName, forgetFolder, loadFolderSync, pickFolder, runFolderSync, saveFolderSync, type FolderSyncDeps, type FolderSyncResult, type SyncFolder } from './folderSync';

/** 앱 쪽에서 쓰는 폴더 동기화 의존성 (지금 계정 사본) */
export function folderSyncDeps(): FolderSyncDeps {
  return {
    dbName: db.name,
    createNotebook: (name) => repo.createNotebook(name),
    notebookExists: async (guid) => !!(await db.notebooks.get(guid)),
    storeFile: (data, mime) => storeFile(data, mime),
    createNote: (nb, init) => repo.createNote(nb, init),
  };
}

export function folderSyncMessage(r: FolderSyncResult): string | null {
  const parts: string[] = [];
  if (r.imported) parts.push(`폴더에서 노트 ${r.imported.toLocaleString('ko-KR')}개를 가져왔습니다.`);
  if (r.skipped.length) parts.push(`너무 큰 파일 ${r.skipped.length}개는 건너뛰었습니다.`);
  if (r.errors.length) parts.push(`가져오지 못한 것: ${r.errors.slice(0, 2).join(', ')}${r.errors.length > 2 ? ` 외 ${r.errors.length - 2}개` : ''}`);
  return parts.length ? parts.join(' ') : null;
}

const same = (a: SyncFolder[], b: SyncFolder[]) => JSON.stringify(a) === JSON.stringify(b);

export function FolderSyncSection() {
  const { toast } = useDialogs();
  const notebooks = useLiveQuery(() => db.notebooks.orderBy('name').toArray(), []) ?? [];
  const [saved, setSaved] = useState<SyncFolder[]>(() => loadFolderSync(db.name).folders);
  const [draft, setDraft] = useState<SyncFolder[]>(saved);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const on = () => {
      const f = loadFolderSync(db.name).folders;
      setSaved(f);
      // 손대지 않았으면 적용 결과(새 노트북 등)를 따라간다
      setDraft((d) => (same(d, saved) ? f : d));
    };
    window.addEventListener('sn:folder-sync', on);
    return () => window.removeEventListener('sn:folder-sync', on);
  }, [saved]);
  const dirty = useMemo(() => !same(draft, saved), [draft, saved]);

  const connect = async () => {
    try {
      const path = await pickFolder();
      if (!path) return;
      if (draft.some((f) => f.path === path)) return toast('이미 연결한 폴더입니다.');
      setDraft((d) => [...d, { path, notebookGuid: null, includeSub: false }]);
    } catch (e) {
      toast(`폴더를 열지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const patch = (path: string, p: Partial<SyncFolder>) => setDraft((d) => d.map((f) => (f.path === path ? { ...f, ...p } : f)));

  const apply = async () => {
    setBusy(true);
    try {
      const st = loadFolderSync(db.name);
      const gone = st.folders.filter((f) => !draft.some((d) => d.path === f.path));
      for (const f of gone) await forgetFolder(f.path).catch(() => undefined);
      const seen = Object.fromEntries(Object.entries(st.seen).filter(([p]) => draft.some((d) => d.path === p)));
      saveFolderSync(db.name, { folders: draft, seen });
      setSaved(draft);
      const r = await runFolderSync(folderSyncDeps());
      toast(folderSyncMessage(r) ?? '변경 사항을 적용했습니다. 새 파일이 생기면 노트로 가져옵니다.');
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-[360px] flex-col">
      <h4 className="text-[16px] font-bold text-ink">폴더 동기화</h4>
      <p className="mt-1 text-[13px] leading-5 text-ink-2">컴퓨터에서 선택한 폴더의 파일을 자동으로 가져옵니다.</p>
      <div className="mt-3">
        <button type="button" onClick={() => void connect()} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-[13px] font-semibold text-on-primary hover:opacity-90">
          <Plus size={16} /> 폴더 연결
        </button>
      </div>
      <div className="mt-5 grid grid-cols-[1fr_1fr_auto] gap-x-3 border-b border-line pb-2 text-[13px] font-semibold text-ink" role="row">
        <span role="columnheader">폴더</span>
        <span role="columnheader">노트북</span>
        <span className="w-[120px]" />
      </div>
      {draft.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-1 py-10 text-center">
          <span className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#7ac143]/20 text-[#7ac143]"><FolderInput size={30} /></span>
          <p className="text-[14px] font-semibold text-ink">첫 번째 폴더를 연결하세요</p>
          <p className="text-[13px] text-ink-2">시작하려면 폴더 연결 버튼을 클릭하세요</p>
        </div>
      ) : (
        <ul className="flex-1" aria-label="연결한 폴더">
          {draft.map((f) => (
            <li key={f.path} className="grid grid-cols-[1fr_1fr_auto] items-center gap-x-3 border-b border-line/60 py-2.5 text-[13px]">
              <span className="min-w-0">
                <span className="block truncate font-medium text-ink" title={f.path}>{folderName(f.path)}</span>
                <span className="block truncate text-[12px] text-ink-3" title={f.path}>{f.path}</span>
              </span>
              <select
                aria-label={`${folderName(f.path)} 노트북`}
                value={f.notebookGuid ?? ''}
                onChange={(e) => patch(f.path, { notebookGuid: e.target.value || null })}
                className="h-8 min-w-0 rounded-md border border-line bg-panel px-2 text-ink"
              >
                <option value="">새 노트북: {folderName(f.path)}</option>
                {notebooks.map((n) => <option key={n.guid} value={n.guid}>{n.name}</option>)}
              </select>
              <span className="flex w-[120px] items-center justify-end gap-2">
                <label className="flex items-center gap-1 whitespace-nowrap text-[12px] text-ink-2" title="하위 폴더의 파일도 가져옵니다">
                  <input type="checkbox" checked={f.includeSub} onChange={(e) => patch(f.path, { includeSub: e.target.checked })} className="accent-accent" />
                  하위 폴더 포함
                </label>
                <button type="button" aria-label={`${folderName(f.path)} 폴더 제거`} title="폴더 제거 (가져온 노트는 남습니다)" onClick={() => setDraft((d) => d.filter((x) => x.path !== f.path))} className="flex h-7 w-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface hover:text-ink">
                  <X size={15} />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex justify-end">
        <button type="button" disabled={!dirty || busy} onClick={() => void apply()} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-[13px] font-semibold text-on-primary disabled:bg-surface disabled:text-ink-3">
          {busy && <Loader2 size={14} className="animate-spin" />}
          변경 사항 적용
        </button>
      </div>
    </div>
  );
}
