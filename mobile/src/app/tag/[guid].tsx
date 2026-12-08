/** 태그 하나가 붙은 노트 (하위 태그 포함) */
import { useMemo } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { MoreHorizontal } from 'lucide-react-native';
import { activeNotes, all, get, useVersion } from '../../lib/store';
import { sortNotes } from '../../lib/sort';
import { useTheme } from '../../lib/theme';
import { CountLabel, Empty, Fab, Header, IconBtn, NoteList, newNote } from '../../ui/kit';
import { tagMenu } from '../../ui/menus';

export default function TagScreen() {
  const { guid } = useLocalSearchParams<{ guid: string }>();
  const v = useVersion();
  const t = useTheme();
  const tag = get('tag', guid);
  const notes = useMemo(() => {
    const ids = new Set([guid]);
    const tags = all('tag');
    for (let grew = true; grew; ) {
      grew = false;
      for (const x of tags) if (x.parentGuid && ids.has(x.parentGuid) && !ids.has(x.guid)) { ids.add(x.guid); grew = true; }
    }
    return sortNotes(activeNotes().filter((n) => n.tagGuids.some((g) => ids.has(g))));
  }, [v, guid]);
  if (!tag) return <View style={{ flex: 1, backgroundColor: t.panel }}><Header back title="태그" /><Empty title="태그가 없습니다" /></View>;
  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <Header back title={`# ${tag.name}`} right={<IconBtn label="태그 메뉴" onPress={() => tagMenu(tag)}><MoreHorizontal size={22} color={t.ink2} /></IconBtn>} />
      <NoteList notes={notes} showNotebook header={notes.length ? <CountLabel>{`노트 ${notes.length}개`}</CountLabel> : null} empty={<Empty title="이 태그가 붙은 노트가 없습니다" />} />
      <Fab onPress={() => newNote(undefined, tag.guid)} bottom={34} />
    </View>
  );
}
