/** 노트 탭: 모든 노트 (명세 ⑤ 7-2 휴대폰 노트 목록) */
import { useMemo } from 'react';
import { View } from 'react-native';
import { ArrowUpDown, FileText, LayoutTemplate, ScanLine, Search } from 'lucide-react-native';
import { router } from 'expo-router';
import { activeNotes, useVersion } from '../../lib/store';
import { getSort, setSort, sortNotes, SORT_LABEL, type SortKey } from '../../lib/sort';
import { useTheme } from '../../lib/theme';
import { CountLabel, Empty, Fab, Header, IconBtn, Logo, NoteList, newNote, startScan } from '../../ui/kit';
import { SyncBadge } from '../../ui/SyncBadge';
import { sheet } from '../../ui/dialogs';

export default function NotesTab() {
  const v = useVersion();
  const t = useTheme();
  const sort = getSort();
  const notes = useMemo(() => sortNotes(activeNotes(), sort), [v, sort]);
  const pickSort = () =>
    sheet(
      (Object.keys(SORT_LABEL) as SortKey[]).map((k) => ({ label: SORT_LABEL[k], selected: k === sort, onPress: () => setSort(k) })),
      '정렬',
    );
  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <Header
        left={<View style={{ paddingLeft: 8 }}><Logo size={28} /></View>}
        title="노트"
        right={
          <>
            <SyncBadge />
            <IconBtn label="검색" onPress={() => router.push('/search')}><Search size={20} color={t.ink2} /></IconBtn>
            <IconBtn label="문서 스캔" onPress={() => startScan()}><ScanLine size={20} color={t.ink2} /></IconBtn>
            <IconBtn label="템플릿으로 새 노트" onPress={() => router.push('/templates')}><LayoutTemplate size={20} color={t.ink2} /></IconBtn>
            <IconBtn label="정렬" onPress={pickSort}><ArrowUpDown size={20} color={t.ink2} /></IconBtn>
          </>
        }
      />
      <NoteList
        notes={notes}
        showNotebook
        header={notes.length ? <CountLabel>{`노트 ${notes.length}개 · ${SORT_LABEL[sort]}순`}</CountLabel> : null}
        empty={<Empty icon={<FileText size={40} color={t.ink3} />} title="아직 노트가 없습니다" body="오른쪽 아래 + 버튼을 눌러 첫 노트를 써 보세요." />}
      />
      <Fab onPress={() => newNote()} />
    </View>
  );
}
