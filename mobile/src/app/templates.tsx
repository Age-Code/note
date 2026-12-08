/** 템플릿으로 새 노트: 내 템플릿(다른 기기에서 만든 것 포함) + 기본 갤러리. 고르면 그 노트를 연다. */
import { useMemo } from 'react';
import { ScrollView, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { FileText, LayoutTemplate, Sun } from 'lucide-react-native';
import { BUILTIN_TEMPLATES } from '@core/templates';
import { all, createNoteFromTemplate, openDailyNote, useVersion } from '../lib/store';
import { useTheme } from '../lib/theme';
import { Header, ListRow, Section } from '../ui/kit';
import { safe, toast } from '../ui/dialogs';

export default function TemplatesScreen() {
  const v = useVersion();
  const t = useTheme();
  const { notebook } = useLocalSearchParams<{ notebook?: string }>();
  const mine = useMemo(() => all('template').sort((a, b) => a.name.localeCompare(b.name, 'ko')), [v]);
  const groups = useMemo(() => [...new Set(BUILTIN_TEMPLATES.map((b) => b.category))], []);
  const go = (guid: string) => router.replace({ pathname: '/note/[guid]', params: { guid } });
  const use = (id: string) => {
    const n = safe(() => createNoteFromTemplate(id, notebook || undefined));
    if (n) go(n.guid);
  };
  const daily = () => {
    const r = safe(() => openDailyNote());
    if (!r) return;
    if (r.created) toast('오늘 노트를 만들었습니다.');
    go(r.note.guid);
  };
  return (
    <View style={{ flex: 1, backgroundColor: t.app }}>
      <Header back title="템플릿으로 새 노트" />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <ListRow icon={<Sun size={18} color={t.accent} />} label="오늘 노트" detail="데일리 노트 열기·만들기" onPress={daily} />
        <ListRow icon={<FileText size={18} color={t.ink2} />} label="빈 노트" onPress={() => use('blank')} />
        {mine.length ? <Section title="내 템플릿" /> : null}
        {mine.map((x) => <ListRow key={x.guid} icon={<LayoutTemplate size={18} color={t.primary} />} label={x.name} detail={x.contentText.slice(0, 40)} onPress={() => use(x.guid)} />)}
        {groups.map((g) => (
          <View key={g}>
            <Section title={`기본 · ${g}`} />
            {BUILTIN_TEMPLATES.filter((b) => b.category === g).map((b) => (
              <ListRow key={b.id} icon={<LayoutTemplate size={18} color={t.ink2} />} label={b.name} detail={b.description} onPress={() => use(b.id)} />
            ))}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}
