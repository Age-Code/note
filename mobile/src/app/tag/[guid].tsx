/** 태그 하나가 붙은 노트 (하위 태그 포함) — 머리(‹ / 검색 · ···) / 큰 제목 / 'N개의 노트' / 목록 / 코랄 FAB */
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { MoreHorizontal, Search, Tag as TagIcon } from 'lucide-react-native';
import { activeNotes, all, get, useVersion } from '../../lib/store';
import { getSort, getSortDir, sortNotes } from '../../lib/sort';
import { useTheme } from '../../lib/theme';
import { EmptyState, Fab, IconBtn, NoteList, newNote } from '../../ui/kit';
import { BackHeader, CountLine, LargeTitle } from '../../ui/TopBar';
import { openListMenu } from '../../ui/NotesView';
import { tagMenu } from '../../ui/menus';

export default function TagScreen() {
  const { guid } = useLocalSearchParams<{ guid: string }>();
  const v = useVersion();
  const t = useTheme();
  const tag = get('tag', guid);
  const [selecting, setSelecting] = useState(false);
  const sort = getSort(), dir = getSortDir();
  const notes = useMemo(() => {
    const ids = new Set([guid]);
    const tags = all('tag');
    for (let grew = true; grew; ) {
      grew = false;
      for (const x of tags) if (x.parentGuid && ids.has(x.parentGuid) && !ids.has(x.guid)) { ids.add(x.guid); grew = true; }
    }
    return sortNotes(activeNotes().filter((n) => n.tagGuids.some((g) => ids.has(g))));
  }, [v, guid, sort, dir]);
  if (!tag) return <View style={{ flex: 1, backgroundColor: t.panel }}><BackHeader /><EmptyState title="태그가 없습니다" /></View>;
  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <BackHeader
        right={
          <>
            <IconBtn label="검색" onPress={() => router.push('/search')}><Search size={21} color={t.ink} /></IconBtn>
            <IconBtn label="태그 메뉴" onPress={() => void openListMenu({
              onSelect: notes.length ? () => setSelecting(true) : undefined,
              extraAfter: [{ label: '태그 빠른 작업', divider: true, icon: <TagIcon size={19} color={t.ink} />, onPress: () => void tagMenu(tag) }],
            })}><MoreHorizontal size={21} color={t.ink} /></IconBtn>
          </>
        }
      />
      <NoteList
        notes={notes}
        showNotebook
        selecting={selecting}
        onSelectEnd={() => setSelecting(false)}
        header={<><LargeTitle>{tag.name}</LargeTitle>{notes.length ? <CountLine>{`${notes.length}개의 노트`}</CountLine> : null}</>}
        empty={<EmptyState title="이 태그가 붙은 노트가 없습니다" action="노트 만들기" onAction={() => newNote(undefined, tag.guid)} />}
      />
      <Fab onPress={() => newNote(undefined, tag.guid)} />
    </View>
  );
}
