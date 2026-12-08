/** 검색 탭: 웹과 같은 검색 문법(src/core/search.ts), 저장된 검색 (명세 ⑤ 7-4) */
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BookmarkPlus, Search as SearchIcon, X } from 'lucide-react-native';
import { all, deleteSearch, saveSearch, useVersion } from '../../lib/store';
import { searchNotes } from '../../lib/search';
import { sortNotes } from '../../lib/sort';
import { useTheme } from '../../lib/theme';
import { CountLabel, Empty, IconBtn, ListRow, NoteList, Section } from '../../ui/kit';
import { confirm, prompt, safe, toast } from '../../ui/dialogs';

const EXAMPLES = ['tag:여행', 'notebook:업무', 'todo:false', 'created:week', 'intitle:회의', 'resource:image/*', '"정확한 구절"', '(제주 OR 부산) -취소'];

export default function SearchTab() {
  const v = useVersion();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ q?: string }>();
  const [q, setQ] = useState(params.q ?? '');
  const query = q.trim();
  const results = useMemo(() => (query ? sortNotes(searchNotes(query)) : []), [query, v]);
  const saved = useMemo(() => all('search').sort((a, b) => a.name.localeCompare(b.name, 'ko')), [v]);

  const save = async () => {
    const name = await prompt({ title: '검색 저장', value: query, ok: '저장' });
    if (name != null && safe(() => saveSearch(name, query))) toast('저장했습니다');
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <View style={[st.top, { paddingTop: insets.top + 10, borderBottomColor: t.line }]}>
        <View style={[st.box, { backgroundColor: t.app, borderColor: t.line }]}>
          <SearchIcon size={18} color={t.ink3} style={{ flexShrink: 0 }} />
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder="노트 찾기"
            placeholderTextColor={t.ink3}
            style={[st.input, { color: t.ink }]}
            returnKeyType="search"
            autoCapitalize="none"
            autoCorrect={false}
            clearButtonMode="never"
          />
          {q ? <IconBtn label="지우기" onPress={() => setQ('')} style={{ width: 30, height: 30 }}><X size={16} color={t.ink3} /></IconBtn> : null}
        </View>
        {query ? <IconBtn label="검색 저장" onPress={save}><BookmarkPlus size={21} color={t.ink2} /></IconBtn> : null}
      </View>
      {query ? (
        <NoteList
          notes={results}
          showNotebook
          header={<CountLabel>{`결과 ${results.length}개`}</CountLabel>}
          empty={<Empty title="찾는 노트가 없습니다" body="다른 낱말이나 검색어를 써 보세요." />}
        />
      ) : (
        <View style={{ flex: 1, backgroundColor: t.app }}>
          {saved.length ? <Section title="저장된 검색" /> : null}
          {saved.map((s) => (
            <ListRow
              key={s.guid}
              icon={<SearchIcon size={18} color={t.accent} />}
              label={s.name}
              detail={s.query !== s.name ? s.query : undefined}
              onPress={() => setQ(s.query)}
              onLongPress={async () => { if (await confirm({ title: `'${s.name}' 삭제`, ok: '삭제', danger: true })) deleteSearch(s.guid); }}
            />
          ))}
          <Section title="검색어 예시" />
          <View style={st.examples}>
            {EXAMPLES.map((e) => (
              <Pressable key={e} onPress={() => setQ(e)} style={[st.example, { borderColor: t.line, backgroundColor: t.panel }]}>
                <Text style={{ color: t.ink2, fontSize: 13 }}>{e}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  box: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, height: 42 },
  input: { flex: 1, fontSize: 16, paddingVertical: 0 },
  examples: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 16 },
  example: { borderWidth: 1, borderStyle: 'dashed', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
});
