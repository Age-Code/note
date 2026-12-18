/**
 * 휴지통 (실물 Evernote 휴대폰, 드라이브 기록 170~171·281~283): ‹ / ··· , 큰 제목 '휴지통 (N)', 줄은 노트 목록과 같은 모양.
 * 노트를 누르면 읽기 전용으로 열리고(노트 작업 메뉴 = 복원 · 영구 삭제), ··· = 정렬 · 휴지통 비우기.
 */
import { useMemo } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { MoreHorizontal, Trash2 } from 'lucide-react-native';
import { emptyTrash, trashedNotes, useVersion } from '../lib/store';
import { useTheme } from '../lib/theme';
import { EmptyState, IconBtn, NoteList } from '../ui/kit';
import { BackHeader, LargeTitle } from '../ui/TopBar';
import { confirm, sheet } from '../ui/dialogs';

export default function TrashScreen() {
  const v = useVersion();
  const t = useTheme();
  const notes = useMemo(() => trashedNotes().sort((a, b) => (b.deleted ?? 0) - (a.deleted ?? 0)), [v]);
  const empty = async () => {
    if (await confirm({ title: '휴지통 비우기', message: `노트 ${notes.length}개를 영구 삭제합니다. 이 작업은 취소할 수 없습니다.`, ok: '비우기', danger: true })) emptyTrash();
  };
  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <BackHeader right={<IconBtn label="휴지통 메뉴" onPress={() => void sheet([
        { label: '정렬 기준', detail: '삭제된 날짜', icon: <MoreHorizontal size={19} color={t.ink3} />, disabled: true, onPress: () => {} },
        { label: '휴지통 비우기', danger: true, disabled: !notes.length, icon: <Trash2 size={19} color={t.danger} />, onPress: empty },
      ])}><MoreHorizontal size={21} color={t.ink} /></IconBtn>} />
      <NoteList
        notes={notes}
        trash
        header={<LargeTitle count={notes.length}>휴지통</LargeTitle>}
        empty={<EmptyState title="휴지통이 비어 있습니다" body="지운 노트는 여기에 모였다가 비우면 영구 삭제됩니다." />}
        onPress={(n) => router.push({ pathname: '/note/[guid]', params: { guid: n.guid } })}
        bottomPad={60}
      />
    </View>
  );
}
