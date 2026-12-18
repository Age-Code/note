/**
 * 바로가기 (실물 Evernote 휴대폰, 드라이브 기록 79·234~239): 머리(프로필 / ···), 'N개의 바로가기',
 * 줄 = 아이콘 + 이름 + 회색 노트 수. ··· → 바로가기 편집(빼기). 비었으면 안내 + '노트 만들기'.
 */
import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { MoreHorizontal, Pencil, Star } from 'lucide-react-native';
import { getShortcuts, toggleShortcut, useVersion } from '../../lib/store';
import { useTheme } from '../../lib/theme';
import { EmptyState, IconBtn, newNote } from '../../ui/kit';
import { CountLine, TabHeader } from '../../ui/TopBar';
import { sheet } from '../../ui/dialogs';
import { useHideOnScroll } from '../../ui/nav';
import { ShortcutIcon, shortcutInfo } from '../../ui/shortcuts';

export default function ShortcutsTab() {
  const v = useVersion();
  const t = useTheme();
  const hide = useHideOnScroll();
  const items = useMemo(() => getShortcuts().map((sc) => ({ sc, info: shortcutInfo(sc) })).filter((x) => x.info), [v]);
  const edit = () => sheet(items.map(({ sc, info }) => ({ label: `${info!.label} 빼기`, icon: <Star size={19} color={t.danger} />, onPress: () => toggleShortcut(sc) })), '바로가기 편집');
  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <TabHeader right={items.length ? <IconBtn label="바로가기 메뉴" onPress={() => void sheet([{ label: '바로가기 편집', icon: <Pencil size={19} color={t.ink} />, onPress: edit }])}><MoreHorizontal size={21} color={t.ink} /></IconBtn> : null} />
      <ScrollView contentContainerStyle={{ paddingBottom: 170 }} {...hide}>
        {items.length ? <CountLine>{`${items.length}개의 바로가기`}</CountLine> : null}
        {items.map(({ sc, info }) => (
          <Pressable key={`${sc.kind}:${sc.id}`} onPress={info!.open} onLongPress={() => void sheet([{ label: '바로가기에서 제거', danger: true, onPress: () => toggleShortcut(sc) }], info!.label)}
            accessibilityRole="button" style={({ pressed }) => [st.row, { borderBottomColor: t.line, backgroundColor: pressed ? t.surface : t.panel }]}>
            <ShortcutIcon kind={sc.kind} color={t.ink} />
            <Text style={{ color: t.ink, fontSize: 16, flexShrink: 1 }} numberOfLines={1}>{info!.label}</Text>
            {info!.count != null ? <Text style={{ color: t.ink3, fontSize: 14 }}>{info!.count}</Text> : null}
          </Pressable>
        ))}
        {!items.length ? (
          <EmptyState title="빠른 액세스를 위해 바로가기를 만드세요" body={'노트나 노트북에서 "···"를 눌러 바로가기에 추가하세요'} action="노트 만들기" onAction={() => newNote()}
            icon={<View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Star size={60} color={t.ink} /></View>} />
        ) : null}
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 17, minHeight: 52, borderBottomWidth: StyleSheet.hairlineWidth },
});
