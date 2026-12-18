/**
 * 노트 탭 (실물 Evernote 휴대폰, 드라이브 기록 60~63·253~257):
 * 머리(프로필 / 검색 · 필터 · ···) / 'N개의 노트' / 목록(보기 4종) / 코랄 FAB(실물 초록) / 빈 화면엔 '노트 만들기'.
 */
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { ListFilter, MoreHorizontal, Search } from 'lucide-react-native';
import { activeNotes, useVersion } from '../../lib/store';
import { getSort, getSortDir, sortNotes } from '../../lib/sort';
import { useTheme } from '../../lib/theme';
import { EmptyState, Fab, IconBtn, NoteList, newNote } from '../../ui/kit';
import { CountLine, TabHeader } from '../../ui/TopBar';
import { FilterLine, filterNotes, NoteFilterModal, openListMenu, useNoteFilter } from '../../ui/NotesView';
import { EMPTY_FILTER } from '@core/noteFilter';
import { useHideOnScroll } from '../../ui/nav';

export default function NotesTab() {
  const v = useVersion();
  const t = useTheme();
  const hide = useHideOnScroll();
  const [selecting, setSelecting] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const [filter, setFilter] = useNoteFilter('noteFilter');
  const sort = getSort(), dir = getSortDir();
  const all = useMemo(() => activeNotes(), [v]);
  const notes = useMemo(() => sortNotes(filterNotes(all, filter)), [all, filter, sort, dir]);
  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <TabHeader
        right={
          <>
            <IconBtn label="검색" onPress={() => router.push('/search')}><Search size={21} color={t.ink} /></IconBtn>
            <IconBtn label="노트 필터링" onPress={() => setFiltering(true)}><ListFilter size={21} color={t.ink} /></IconBtn>
            <IconBtn label="노트 목록 메뉴" onPress={() => void openListMenu({ onSelect: () => setSelecting(true) })}><MoreHorizontal size={21} color={t.ink} /></IconBtn>
          </>
        }
      />
      <NoteList
        notes={notes}
        selecting={selecting}
        onSelectEnd={() => setSelecting(false)}
        {...hide}
        header={all.length ? <><FilterLine f={filter} onClear={() => setFilter(EMPTY_FILTER)} onOpen={() => setFiltering(true)} /><CountLine>{`${notes.length}개의 노트`}</CountLine></> : null}
        empty={all.length
          ? <EmptyState title="노트를 찾을 수 없습니다" body="다른 필터를 사용해 보세요." action="필터 지우기" onAction={() => setFilter(EMPTY_FILTER)} />
          : <EmptyState title="첫 번째 노트를 만들기" body="노트로 생각, 아이디어 및 중요한 세부 정보를 기록해 보세요." action="노트 만들기" onAction={() => newNote()} />}
      />
      <Fab onPress={() => newNote()} />
      <NoteFilterModal visible={filtering} value={filter} onClose={() => setFiltering(false)} onApply={setFilter} />
    </View>
  );
}
