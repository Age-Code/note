/** 길게 누르거나 ··· 를 눌렀을 때 뜨는 메뉴 */
import type { Notebook, Tag } from '@core/types';
import { deleteNotebook, deleteTag, isShortcut, renameNotebook, renameTag, setDefaultNotebook, setNotebookStack, toggleShortcut } from '../lib/store';
import { confirm, prompt, safe, sheet } from './dialogs';

export async function notebookMenu(nb: Notebook) {
  await sheet(
    [
      { label: '이름 바꾸기', onPress: async () => { const v = await prompt({ title: '노트북 이름', value: nb.name }); if (v != null) safe(() => renameNotebook(nb.guid, v)); } },
      { label: nb.stack ? '스택 바꾸기·빼기' : '스택에 넣기', onPress: async () => { const v = await prompt({ title: '스택 이름', message: '비워 두면 스택에서 뺍니다.', value: nb.stack ?? '' }); if (v != null) safe(() => setNotebookStack(nb.guid, v)); } },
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
      { label: isShortcut('tag', tag.guid) ? '바로가기에서 빼기' : '바로가기에 넣기', onPress: () => safe(() => toggleShortcut({ kind: 'tag', id: tag.guid })) },
      { label: '태그 삭제', danger: true, onPress: async () => { if (await confirm({ title: `'${tag.name}' 태그 삭제`, message: '노트에서 이 태그만 떼고 노트는 남깁니다.', ok: '삭제', danger: true })) deleteTag(tag.guid); } },
    ],
    `태그 · ${tag.name}`,
  );
}
