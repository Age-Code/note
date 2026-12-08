/** 노트북 하나의 노트 */
import { useMemo } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { MoreHorizontal, FileText } from 'lucide-react-native';
import { activeNotes, get, useVersion } from '../../lib/store';
import { sortNotes } from '../../lib/sort';
import { useTheme } from '../../lib/theme';
import { CountLabel, Empty, Fab, Header, IconBtn, NoteList, newNote } from '../../ui/kit';
import { notebookMenu } from '../../ui/menus';

export default function NotebookScreen() {
  const { guid } = useLocalSearchParams<{ guid: string }>();
  const v = useVersion();
  const t = useTheme();
  const nb = get('notebook', guid);
  const notes = useMemo(() => sortNotes(activeNotes().filter((n) => n.notebookGuid === guid)), [v, guid]);
  if (!nb) return <View style={{ flex: 1, backgroundColor: t.panel }}><Header back title="노트북" /><Empty title="노트북이 없습니다" /></View>;
  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <Header back title={nb.name} sub={nb.stack ? `스택 · ${nb.stack}` : undefined} right={<IconBtn label="노트북 메뉴" onPress={() => notebookMenu(nb)}><MoreHorizontal size={22} color={t.ink2} /></IconBtn>} />
      <NoteList
        notes={notes}
        header={notes.length ? <CountLabel>{`노트 ${notes.length}개`}</CountLabel> : null}
        empty={<Empty icon={<FileText size={40} color={t.ink3} />} title="이 노트북에 노트가 없습니다" />}
      />
      <Fab onPress={() => newNote(nb.guid)} bottom={34} />
    </View>
  );
}
