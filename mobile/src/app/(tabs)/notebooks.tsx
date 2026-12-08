/** 노트북 탭: 스택별로 묶은 노트북 목록, 태그·휴지통으로 가는 줄 */
import { useMemo } from 'react';
import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { Book, BookPlus, Layers, Star, Tag as TagIcon, Trash2 } from 'lucide-react-native';
import type { Notebook } from '@core/types';
import { activeNotes, all, createNotebook, isShortcut, trashedNotes, useVersion } from '../../lib/store';
import { notebookMenu } from '../../ui/menus';
import { useTheme } from '../../lib/theme';
import { Header, IconBtn, ListRow, Section } from '../../ui/kit';
import { prompt, safe } from '../../ui/dialogs';

export default function NotebooksTab() {
  const v = useVersion();
  const t = useTheme();
  const { groups, counts, tagCount, trash } = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of activeNotes()) counts.set(n.notebookGuid, (counts.get(n.notebookGuid) ?? 0) + 1);
    const nbs = all('notebook').sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    const stacks = new Map<string, Notebook[]>();
    const loose: Notebook[] = [];
    for (const nb of nbs) {
      if (nb.stack) stacks.set(nb.stack, [...(stacks.get(nb.stack) ?? []), nb]);
      else loose.push(nb);
    }
    const groups: { stack: string | null; items: Notebook[] }[] = [
      ...[...stacks.entries()].sort(([a], [b]) => a.localeCompare(b, 'ko')).map(([stack, items]) => ({ stack, items })),
      { stack: null, items: loose },
    ];
    return { groups, counts, tagCount: all('tag').length, trash: trashedNotes().length };
  }, [v]);

  const add = async () => {
    const name = await prompt({ title: '새 노트북', placeholder: '노트북 이름', ok: '만들기' });
    if (name == null) return;
    const nb = safe(() => createNotebook(name));
    if (nb) router.push({ pathname: '/notebook/[guid]', params: { guid: nb.guid } });
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.app }}>
      <Header title="노트북" right={<IconBtn label="새 노트북" onPress={add}><BookPlus size={21} color={t.ink2} /></IconBtn>} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        {groups.map((g) =>
          g.items.length ? (
            <View key={g.stack ?? '-'}>
              {g.stack ? (
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Section title={`스택 · ${g.stack}`} />
                </View>
              ) : groups.length > 1 ? <Section title="노트북" /> : <View style={{ height: 8 }} />}
              {g.items.map((nb) => (
                <ListRow
                  key={nb.guid}
                  icon={g.stack ? <Layers size={19} color={t.accent} /> : <Book size={19} color={t.accent} />}
                  label={nb.name + (nb.isDefault ? ' (기본)' : '')}
                  detail={String(counts.get(nb.guid) ?? 0)}
                  right={isShortcut('notebook', nb.guid) ? <Star size={14} color={t.primary} fill={t.primary} style={{ marginLeft: 8 }} /> : null}
                  onPress={() => router.push({ pathname: '/notebook/[guid]', params: { guid: nb.guid } })}
                  onLongPress={() => notebookMenu(nb)}
                />
              ))}
            </View>
          ) : null,
        )}
        <Section title="정리" />
        <ListRow icon={<TagIcon size={19} color={t.ink2} />} label="태그" detail={String(tagCount)} onPress={() => router.push('/tags')} />
        <ListRow icon={<Trash2 size={19} color={t.ink2} />} label="휴지통" detail={String(trash)} onPress={() => router.push('/trash')} />
      </ScrollView>
    </View>
  );
}
