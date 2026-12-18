/** 길게 누르거나 ··· 를 눌렀을 때 뜨는 메뉴 */
import type { Notebook, Tag } from '@core/types';
import { TAG_COLORS } from '@core/tagColors';
import { createNotebook, createTag, deleteNotebook, deleteTag, isShortcut, renameNotebook, renameTag, setTagColor, setDefaultNotebook, setNotebookStack, toggleShortcut } from '../lib/store';
import { router } from 'expo-router';
import { ensureUploaded, myId, online } from '../lib/share';
import { confirm, prompt, safe, sheet, toast } from './dialogs';

/** 공유 화면 열기 (서버에 아직 없으면 먼저 동기화) */
export async function openShare(kind: 'note' | 'notebook', guid: string, title: string) {
  const why = await ensureUploaded(kind, guid);
  if (why) return toast(why);
  router.push({ pathname: '/share/[guid]', params: { guid, owner: myId(), kind, title } });
}

export async function notebookMenu(nb: Notebook) {
  await sheet(
    [
      { label: '이름 바꾸기', onPress: async () => { const v = await prompt({ title: '노트북 이름', value: nb.name }); if (v != null) safe(() => renameNotebook(nb.guid, v)); } },
      { label: nb.stack ? '스택 바꾸기·빼기' : '스택에 넣기', onPress: async () => { const v = await prompt({ title: '스택 이름', message: '비워 두면 스택에서 뺍니다.', value: nb.stack ?? '' }); if (v != null) safe(() => setNotebookStack(nb.guid, v)); } },
      ...(online() ? [{ label: '노트북 공유', onPress: () => void openShare('notebook', nb.guid, nb.name) }] : []),
      { label: isShortcut('notebook', nb.guid) ? '바로가기에서 빼기' : '바로가기에 넣기', onPress: () => safe(() => toggleShortcut({ kind: 'notebook', id: nb.guid })) },
      ...(nb.isDefault ? [] : [{ label: '기본 노트북으로', onPress: () => setDefaultNotebook(nb.guid) }]),
      ...(nb.isDefault
        ? []
        : [{ label: '노트북 삭제', danger: true, onPress: async () => { if (await confirm({ title: `'${nb.name}' 삭제`, message: '안의 노트는 휴지통으로 갑니다.', ok: '삭제', danger: true })) safe(() => deleteNotebook(nb.guid)); } }]),
    ],
    nb.name,
  );
}


export async function tagMenu(tag: Tag) {
  await sheet(
    [
      { label: '이름 바꾸기', onPress: async () => { const v = await prompt({ title: '태그 이름', value: tag.name }); if (v != null) safe(() => renameTag(tag.guid, v)); } },
      { label: '색 정하기', onPress: () => void sheet([
        { label: tag.color ? '색 없음' : '색 없음 ✓', onPress: () => safe(() => setTagColor(tag.guid, null)) },
        ...TAG_COLORS.map((c) => ({ label: `● ${c.label}${tag.color === c.id ? ' ✓' : ''}`, onPress: () => safe(() => setTagColor(tag.guid, c.id)) })),
      ], `태그 색 · ${tag.name}`) },
      { label: isShortcut('tag', tag.guid) ? '바로가기에서 빼기' : '바로가기에 넣기', onPress: () => safe(() => toggleShortcut({ kind: 'tag', id: tag.guid })) },
      { label: '태그 삭제', danger: true, onPress: async () => { if (await confirm({ title: `'${tag.name}' 태그 삭제`, message: '노트에서 이 태그만 떼고 노트는 남깁니다.', ok: '삭제', danger: true })) deleteTag(tag.guid); } },
    ],
    `태그 · ${tag.name}`,
  );
}

/** 노트북 만들기 (실물: 취소 · 만들기, 이름 칸 + 설명) → 만든 노트북 열기 */
export async function newNotebookFlow() {
  const name = await prompt({ title: '노트북 만들기', message: '노트북은 공통된 주제를 중심으로 노트를 정리할 때 유용합니다.', placeholder: '노트북 이름', ok: '만들기' });
  if (name == null) return;
  const nb = safe(() => createNotebook(name));
  if (nb) router.push({ pathname: '/notebook/[guid]', params: { guid: nb.guid } });
}

export async function newTagFlow() {
  const name = await prompt({ title: '새 태그', placeholder: '태그 이름', ok: '생성' });
  if (name != null) safe(() => createTag(name));
}
