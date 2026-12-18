/**
 * 노트북 하나 (실물 Evernote 휴대폰, 드라이브 기록 76~77·175·206~213·278):
 * 머리(‹ / 검색 · 필터 · ···) / 큰 제목 / 'N개의 노트' / 목록(고정한 노트 먼저) / 코랄 FAB.
 * ··· = 노트 선택 · 노트북 공유 │ 보기 옵션 · 정렬 기준 · 바로가기 · 스택으로 이동·스택에서 제거 │ 이름 바꾸기 · 기본 노트북 · 노트북 삭제 · 노트 설정
 */
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { BookCheck, FolderInput, FolderOutput, ListFilter, MoreHorizontal, Pencil, Search, Share, Star, Trash2 } from 'lucide-react-native';
import { EMPTY_FILTER, pinnedFirst } from '@core/noteFilter';
import { activeNotes, deleteNotebook, get, isShortcut, renameNotebook, setDefaultNotebook, setNotebookStack, toggleShortcut, useVersion } from '../../lib/store';
import { getSort, getSortDir, sortNotes } from '../../lib/sort';
import { online } from '../../lib/share';
import { useTheme } from '../../lib/theme';
import { EmptyState, Fab, IconBtn, NoteList, newNote } from '../../ui/kit';
import { BackHeader, CountLine, LargeTitle } from '../../ui/TopBar';
import { FilterLine, filterNotes, NoteFilterModal, openListMenu } from '../../ui/NotesView';
import { openShare } from '../../ui/menus';
import { confirm, prompt, safe, toast } from '../../ui/dialogs';
import type { NoteFilter } from '@core/noteFilter';

export default function NotebookScreen() {
  const { guid } = useLocalSearchParams<{ guid: string }>();
  const v = useVersion();
  const t = useTheme();
  const nb = get('notebook', guid);
  const [selecting, setSelecting] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const [filter, setFilter] = useState<NoteFilter>(EMPTY_FILTER);
  const sort = getSort(), dir = getSortDir();
  const mine = useMemo(() => activeNotes().filter((n) => n.notebookGuid === guid), [v, guid]);
  const notes = useMemo(() => { const { pinned, rest } = pinnedFirst(sortNotes(filterNotes(mine, filter))); return [...pinned, ...rest]; }, [mine, filter, sort, dir]);
  if (!nb) return <View style={{ flex: 1, backgroundColor: t.panel }}><BackHeader /><EmptyState title="노트북이 없습니다" body="지워졌거나 다른 기기에서 삭제됐습니다." /></View>;

  const menu = () =>
    openListMenu({
      onSelect: mine.length ? () => setSelecting(true) : undefined,
      extra: online() ? [{ label: '노트북 공유', icon: <Share size={19} color={t.ink} />, onPress: () => void openShare('notebook', nb.guid, nb.name) }] : [],
      extraAfter: [
        { label: isShortcut('notebook', nb.guid) ? '바로가기에서 제거' : '바로가기에 추가', icon: <Star size={19} color={t.ink} />, onPress: () => safe(() => toggleShortcut({ kind: 'notebook', id: nb.guid })) },
        { label: '스택으로 이동', icon: <FolderInput size={19} color={t.ink} />, onPress: async () => { const s = await prompt({ title: '스택으로 이동', message: '스택은 주제가 비슷한 여러 노트북을 묶을 때 써요. 스택은 나에게만 보여요.', placeholder: '스택 이름', value: nb.stack ?? '', ok: '완료' }); if (s?.trim()) safe(() => setNotebookStack(nb.guid, s)); } },
        ...(nb.stack ? [{ label: '스택에서 제거', icon: <FolderOutput size={19} color={t.ink} />, onPress: () => safe(() => setNotebookStack(nb.guid, null)) }] : []),
        { label: '노트북 이름 바꾸기', divider: true, icon: <Pencil size={19} color={t.ink} />, onPress: async () => { const s = await prompt({ title: '노트북 이름 바꾸기', value: nb.name, ok: '완료' }); if (s != null) safe(() => renameNotebook(nb.guid, s)); } },
        { label: '기본 노트북으로', icon: <BookCheck size={19} color={t.ink} />, disabled: nb.isDefault, onPress: () => { setDefaultNotebook(nb.guid); toast(`'${nb.name}'을(를) 기본 노트북으로 정했습니다`); } },
        {
          label: '노트북 삭제', danger: true, disabled: nb.isDefault, icon: <Trash2 size={19} color={nb.isDefault ? t.ink3 : t.danger} />,
          onPress: async () => {
            if (!(await confirm({ title: `"${nb.name}" 노트북을 삭제하시겠습니까?`, message: '이 노트북의 모든 노트가 휴지통으로 이동됩니다.', ok: '삭제', danger: true }))) return;
            if (safe(() => { deleteNotebook(nb.guid); return true; })) { router.back(); toast('노트북을 삭제했습니다'); }
          },
        },
      ],
    });

  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <BackHeader
        right={
          <>
            <IconBtn label="검색" onPress={() => router.push('/search')}><Search size={21} color={t.ink} /></IconBtn>
            <IconBtn label="노트 필터링" onPress={() => setFiltering(true)}><ListFilter size={21} color={t.ink} /></IconBtn>
            <IconBtn label="노트북 메뉴" onPress={menu}><MoreHorizontal size={21} color={t.ink} /></IconBtn>
          </>
        }
      />
      <NoteList
        notes={notes}
        selecting={selecting}
        onSelectEnd={() => setSelecting(false)}
        header={<>
          <LargeTitle>{nb.name}</LargeTitle>
          <FilterLine f={filter} onClear={() => setFilter(EMPTY_FILTER)} onOpen={() => setFiltering(true)} />
          {mine.length ? <CountLine>{`${notes.length}개의 노트`}</CountLine> : null}
        </>}
        empty={mine.length
          ? <EmptyState title="노트를 찾을 수 없습니다" body="다른 필터를 사용해 보세요." action="필터 지우기" onAction={() => setFilter(EMPTY_FILTER)} />
          : <EmptyState title="모든 것은 노트와 함께 시작됩니다." body="노트로 생각, 아이디어 및 중요한 세부 정보를 기록해 보세요." action="노트 만들기" onAction={() => newNote(nb.guid)} />}
      />
      <Fab onPress={() => newNote(nb.guid)} />
      <NoteFilterModal visible={filtering} value={filter} hideLocated onClose={() => setFiltering(false)} onApply={setFilter} />
    </View>
  );
}
