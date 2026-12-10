import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { repo } from '../db/repo';
import type { Notebook, Shortcut, Tag } from '../core/types';
import { useDialogs, useSafe } from './dialogs';
import type { MenuItem } from './Menu';
import { exportNotesToEnex } from '../db/enexIO';
import { NewTagDialog, TagColorPicker } from './tagStyle';
import type { View } from './view';

export interface NotebookShareHook { isShared(guid: string): boolean; open(nb: Notebook): void }

export const hasShortcut = (list: Shortcut[], kind: Shortcut['kind'], id: string) => list.some((s) => s.kind === kind && s.id === id);

/**
 * 노트북·태그의 ··· 메뉴. 사이드바와 노트북·태그 화면이 같이 쓴다.
 * colorDialog는 '색 정하기…'를 골랐을 때 뜨는 창이라 부르는 쪽이 그려 줘야 한다.
 */
export function useOrgMenus({ view, setView, notebookShare }: { view: View; setView(v: View): void; notebookShare?: NotebookShareHook }) {
  const tags = useLiveQuery(() => db.tags.orderBy('name').toArray(), []) ?? [];
  const shortcuts = useLiveQuery(() => repo.getShortcuts(), []) ?? [];
  const { prompt, confirm, toast } = useDialogs();
  const safe = useSafe();
  const [colorFor, setColorFor] = useState<Tag | null>(null);
  const isActive = (v: View) => JSON.stringify(v) === JSON.stringify(view);

  const newNotebook = async () => {
    const n = await prompt({ title: '새 노트북', desc: '노트북은 같은 주제의 노트를 묶을 때 좋아요. 나만 보거나 다른 사람과 공유할 수 있어요.', placeholder: '노트북 이름', confirmText: '만들기', required: true });
    if (!n) return;
    const nb = await safe(() => repo.createNotebook(n));
    if (nb) setView({ type: 'notebook', guid: nb.guid });
  };
  const [newTagOpen, setNewTagOpen] = useState(false);
  const newTag = () => setNewTagOpen(true);

  const notebookMenu = (nb: Notebook): MenuItem[] => [
    { label: '이름 바꾸기', onSelect: async () => { const n = await prompt({ title: '노트북 이름 바꾸기', initial: nb.name }); if (n != null) safe(() => repo.renameNotebook(nb.guid, n)); } },
    { label: nb.stack ? '스택 바꾸기·빼기' : '스택에 넣기', onSelect: async () => { const s = await prompt({ title: '스택', label: '스택 이름 (비우면 스택에서 뺌)', initial: nb.stack ?? '' }); if (s != null) safe(() => repo.setNotebookStack(nb.guid, s)); } },
    { label: '기본 노트북으로 지정', disabled: nb.isDefault, onSelect: () => safe(() => repo.setDefaultNotebook(nb.guid)) },
    { label: hasShortcut(shortcuts, 'notebook', nb.guid) ? '바로가기에서 빼기' : '바로가기에 추가', onSelect: () => safe(() => repo.toggleShortcut({ kind: 'notebook', id: nb.guid })) },
    ...(notebookShare ? [{ label: notebookShare.isShared(nb.guid) ? '노트북 공유 설정' : '노트북 공유', onSelect: () => notebookShare.open(nb) }] : []),
    { label: 'ENEX로 내보내기', onSelect: async () => {
      const guids = await db.notes.where('notebookGuid').equals(nb.guid).filter((n) => n.active).primaryKeys();
      if (!guids.length) return toast('이 노트북에 노트가 없습니다.');
      await safe(() => exportNotesToEnex(guids, nb.name));
    } },
    { label: 'HTML로 내보내기', onSelect: async () => {
      const notes = (await db.notes.where('notebookGuid').equals(nb.guid).filter((n) => n.active).toArray()).sort((a, b) => b.updated - a.updated);
      if (!notes.length) return toast('이 노트북에 노트가 없습니다.');
      const { exportNotesHtml } = await import('./exportHtml');
      await safe(() => exportNotesHtml(nb.name, notes));
    } },
    { label: 'PDF로 내보내기 (인쇄)', onSelect: async () => {
      const notes = (await db.notes.where('notebookGuid').equals(nb.guid).filter((n) => n.active).toArray()).sort((a, b) => b.updated - a.updated);
      if (!notes.length) return toast('이 노트북에 노트가 없습니다.');
      toast("인쇄 창의 '대상'에서 'PDF로 저장'을 고르세요.");
      const { printNotebook } = await import('./exportHtml');
      await safe(() => printNotebook(nb.name, notes));
    } },
    { label: '노트북 삭제', danger: true, separatorBefore: true, onSelect: async () => {
      if (await confirm({ title: `'${nb.name}' 삭제`, body: '노트북 안의 노트는 휴지통으로 이동합니다.', confirmText: '삭제', danger: true })) {
        await safe(() => repo.deleteNotebook(nb.guid));
        if (isActive({ type: 'notebook', guid: nb.guid })) setView({ type: 'all' });
      }
    } },
  ];

  const tagMenu = (t: Tag): MenuItem[] => [
    { label: '색 정하기…', onSelect: () => setColorFor(t) },
    { label: '이름 바꾸기', onSelect: async () => { const n = await prompt({ title: '태그 이름 바꾸기', initial: t.name }); if (n != null) safe(() => repo.renameTag(t.guid, n)); } },
    { label: '하위 태그 만들기', onSelect: async () => { const n = await prompt({ title: `'${t.name}' 아래 새 태그` }); if (n) safe(() => repo.createTag(n, t.guid)); } },
    { label: '상위 태그 바꾸기', onSelect: async () => {
      const n = await prompt({ title: '상위 태그', label: '상위 태그 이름 (비우면 맨 위로)', initial: tags.find((x) => x.guid === t.parentGuid)?.name ?? '' });
      if (n == null) return;
      const parent = n.trim() ? tags.find((x) => x.name.toLocaleLowerCase() === n.trim().toLocaleLowerCase()) : null;
      if (n.trim() && !parent) return safe(async () => { throw new Error(`'${n}' 태그가 없습니다.`); });
      safe(() => repo.setTagParent(t.guid, parent?.guid ?? null));
    } },
    { label: hasShortcut(shortcuts, 'tag', t.guid) ? '바로가기에서 빼기' : '바로가기에 추가', onSelect: () => safe(() => repo.toggleShortcut({ kind: 'tag', id: t.guid })) },
    { label: '태그 삭제', danger: true, separatorBefore: true, onSelect: async () => {
      if (await confirm({ title: `'${t.name}' 태그 삭제`, body: '노트에서 이 태그가 떨어집니다. 노트는 지워지지 않습니다.', confirmText: '삭제', danger: true })) {
        await safe(() => repo.deleteTag(t.guid));
        if (isActive({ type: 'tag', guid: t.guid })) setView({ type: 'all' });
      }
    } },
  ];

  const colorDialog = (colorFor || newTagOpen) && (<>{newTagOpen && <NewTagDialog tags={tags} onClose={() => setNewTagOpen(false)} onCreate={async (name, parent, color) => {
    const t = await safe(() => repo.createTag(name, parent));
    if (t && color) await safe(() => repo.setTagColor(t.guid, color));
    if (t) setNewTagOpen(false);
  }} />}{colorFor && (
    <div className="fixed inset-0 z-50 flex items-center justify-center sn-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setColorFor(null); }}
      onKeyDown={(e) => { if (e.key === 'Escape') setColorFor(null); }} role="dialog" aria-label={`'${colorFor.name}' 태그 색`}>
      <div className="w-[340px] rounded-xl bg-app p-4 shadow-xl">
        <div className="mb-3 text-[15px] font-semibold text-ink">‘{colorFor.name}’ 태그 색</div>
        <TagColorPicker value={tags.find((x) => x.guid === colorFor.guid)?.color ?? null} onPick={(c) => { const g = colorFor.guid; setColorFor(null); safe(() => repo.setTagColor(g, c)); }} />
        <div className="mt-4 flex justify-end"><button type="button" autoFocus onClick={() => setColorFor(null)} className="h-8 rounded-md px-3 text-[13px] text-ink-2 hover:bg-surface">닫기</button></div>
      </div>
    </div>
  )}</>);

  return { notebookMenu, tagMenu, colorDialog, newNotebook, newTag, shortcuts };
}
