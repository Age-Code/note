/** 태그 목록 (중첩은 들여쓰기) */
import { tagColorHex } from '@core/tagColors';
import { useMemo } from 'react';
import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { Plus, Tag as TagIcon } from 'lucide-react-native';
import type { Tag } from '@core/types';
import { activeNotes, all, createTag, useVersion } from '../lib/store';
import { useTheme } from '../lib/theme';
import { Empty, Header, IconBtn, ListRow } from '../ui/kit';
import { prompt, safe } from '../ui/dialogs';
import { tagMenu } from '../ui/menus';

export default function TagsScreen() {
  const v = useVersion();
  const t = useTheme();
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
  const add = async () => {
    const name = await prompt({ title: '새 태그', placeholder: '태그 이름', ok: '만들기' });
    if (name != null) safe(() => createTag(name));
  };
  return (
    <View style={{ flex: 1, backgroundColor: t.app }}>
      <Header back title="태그" right={<IconBtn label="새 태그" onPress={add}><Plus size={22} color={t.ink2} /></IconBtn>} />
      <ScrollView>
        {rows.length ? (
          rows.map(({ tag, depth, count }) => (
            <ListRow key={tag.guid} indent={depth} icon={<TagIcon size={18} color={tagColorHex(tag.color) ?? t.accent} />} label={tag.name} detail={String(count)} onPress={() => router.push({ pathname: '/tag/[guid]', params: { guid: tag.guid } })} onLongPress={() => tagMenu(tag)} />
          ))
        ) : (
          <Empty icon={<TagIcon size={40} color={t.ink3} />} title="태그가 없습니다" body="노트 아래 태그 줄에서 붙이면 여기에 생깁니다." />
        )}
      </ScrollView>
    </View>
  );
}
