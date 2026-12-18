/**
 * 태그 (실물 Evernote 휴대폰, 드라이브 기록 90·229~233): 머리(프로필 / ···), 'N개의 태그',
 * 줄 = 색 태그 칩 + 회색 노트 수(하위 태그는 들여쓰기), 누르면 그 태그의 노트, 길게 누르면 빠른 작업. 태그 강조색 FAB = 새 태그.
 */
import { tagColorHex } from '@core/tagColors';
import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { MoreHorizontal, Tag as TagIcon, TagsIcon } from 'lucide-react-native';
import type { Tag } from '@core/types';
import { activeNotes, all, useVersion } from '../../lib/store';
import { useTheme } from '../../lib/theme';
import { EmptyState, Fab, IconBtn } from '../../ui/kit';
import { CountLine, TabHeader } from '../../ui/TopBar';
import { sheet } from '../../ui/dialogs';
import { newTagFlow, tagMenu } from '../../ui/menus';
import { useHideOnScroll } from '../../ui/nav';

export default function TagsScreen() {
  const v = useVersion();
  const t = useTheme();
  const hide = useHideOnScroll();
  const rows = useMemo(() => {
    const tags = all('tag').sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    const counts = new Map<string, number>();
    for (const n of activeNotes()) for (const g of n.tagGuids) counts.set(g, (counts.get(g) ?? 0) + 1);
    const out: { tag: Tag; depth: number; count: number }[] = [];
    const known = new Set(tags.map((x) => x.guid));
    const walk = (parent: string | null, depth: number) => {
      for (const tag of tags.filter((x) => (parent ? x.parentGuid === parent : !x.parentGuid || !known.has(x.parentGuid)))) {
        out.push({ tag, depth, count: counts.get(tag.guid) ?? 0 });
        if (depth < 8) walk(tag.guid, depth + 1);
      }
    };
    walk(null, 0);
    return out;
  }, [v]);
  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <TabHeader right={<IconBtn label="태그 메뉴" onPress={() => void sheet([{ label: '새 태그', icon: <TagIcon size={19} color={t.ink} />, onPress: newTagFlow }])}><MoreHorizontal size={21} color={t.ink} /></IconBtn>} />
      <ScrollView contentContainerStyle={{ paddingBottom: 170 }} {...hide}>
        {rows.length ? <CountLine>{`${rows.length}개의 태그`}</CountLine> : null}
        {rows.length ? (
          rows.map(({ tag, depth, count }) => {
            const hex = tagColorHex(tag.color);
            return (
              <Pressable key={tag.guid} onPress={() => router.push({ pathname: '/tag/[guid]', params: { guid: tag.guid } })} onLongPress={() => tagMenu(tag)}
                accessibilityRole="button" accessibilityLabel={`${tag.name} 태그, 노트 ${count}개`}
                style={({ pressed }) => [st.row, { paddingLeft: 17 + depth * 18, borderBottomColor: t.line, backgroundColor: pressed ? t.surface : t.panel }]}>
                <View style={[st.chip, { backgroundColor: hex ?? t.chip }]}>
                  <TagIcon size={13} color={hex ? '#fff' : t.ink2} />
                  <Text style={{ color: hex ? '#fff' : t.ink, fontSize: 14 }} numberOfLines={1}>{tag.name}</Text>
                </View>
                <Text style={{ color: t.ink3, fontSize: 14 }}>{count}</Text>
              </Pressable>
            );
          })
        ) : (
          <EmptyState title="아직 태그가 없어요" body="노트 위 태그 줄이나 오른쪽 아래 버튼으로 첫 태그를 만들어 보세요." action="첫 태그 만들기" color={t.accent} onAction={newTagFlow}
            icon={<View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><TagsIcon size={56} color={t.accent} /></View>} />
        )}
      </ScrollView>
      <Fab onPress={newTagFlow} label="새 태그" color={t.accent} icon={<TagIcon size={24} color="#fff" />} />
    </View>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 17, minHeight: 50, borderBottomWidth: StyleSheet.hairlineWidth },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 5, paddingHorizontal: 8, height: 27, maxWidth: '80%' },
});
