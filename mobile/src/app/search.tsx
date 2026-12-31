/** 검색 화면(홈·노트 위쪽 검색에서 엶): 웹과 같은 검색 문법(src/core/search.ts), 저장된 검색 (명세 ⑤ 7-4) */
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BookmarkPlus, ChevronLeft, Orbit, Search as SearchIcon, Sparkles, X } from 'lucide-react-native';
import { all, deleteSearch, saveSearch, useVersion } from '../lib/store';
import { searchNotes } from '../lib/search';
import { sortNotes } from '../lib/sort';
import { useTheme } from '../lib/theme';
import { CountLabel, Empty, IconBtn, ListRow, NoteList, Section, openNote } from '../ui/kit';
import { aiApi, useAiStatus } from '../lib/ai';
import { get } from '../lib/store';
import type { AiSearchResult } from '@core/ai';
import { SEMANTIC_LABEL, type SemanticResult } from '@core/semantic';
import { online, semanticApi } from '../lib/share';
import { confirm, prompt, safe, toast } from '../ui/dialogs';

const EXAMPLES = ['tag:여행', 'notebook:업무', 'todo:false', 'created:week', 'intitle:회의', 'resource:image/*', '"정확한 구절"', '(제주 OR 부산) -취소'];

export default function SearchTab() {
  const v = useVersion();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ q?: string }>();
  const [q, setQ] = useState(params.q ?? '');
  const query = q.trim();
  const results = useMemo(() => (query ? sortNotes(searchNotes(query)) : []), [query, v]);
  const ai = useAiStatus();
  const saved = useMemo(() => all('search').sort((a, b) => a.name.localeCompare(b.name, 'ko')), [v]);

  const save = async () => {
    const name = await prompt({ title: '검색 저장', value: query, ok: '저장' });
    if (name != null && safe(() => saveSearch(name, query))) toast('바로가기에 저장했습니다');
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <View style={[st.top, { paddingTop: insets.top + 10, borderBottomColor: t.line }]}>
        {/* 홈·노트 위쪽 검색에서 여는 화면 → 돌아가기 */}
        <IconBtn label="뒤로" onPress={() => (router.canGoBack() ? router.back() : router.navigate('/'))}><ChevronLeft size={26} color={t.accent} /></IconBtn>
        <View style={[st.box, { backgroundColor: t.app, borderColor: t.line }]}>
          <SearchIcon size={18} color={t.ink3} style={{ flexShrink: 0 }} />
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder="노트 찾기"
            placeholderTextColor={t.ink3}
            style={[st.input, { color: t.ink }]}
            autoFocus={!params.q}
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
          find={query}
          header={<>{ai?.enabled ? <AiSearch query={query} /> : null}{online() ? <SimilarNotes query={query} shown={results.map((n) => n.guid)} /> : null}<CountLabel>{`결과 ${results.length}개`}</CountLabel></>}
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

/** 뜻(또는 표현)이 비슷한 노트 — 일반 검색 결과에 없는 것만. 서버에 로그인했을 때 (키 없이도 됨) */
function SimilarNotes({ query, shown }: { query: string; shown: string[] }) {
  const t = useTheme();
  const [res, setRes] = useState<SemanticResult | null>(null);
  const q = query.replace(/\b[a-z]+:("[^"]*"|\S+)/gi, ' ').replace(/[-"*]/g, ' ').trim();
  useEffect(() => {
    setRes(null);
    if (q.length < 2) return;
    let live = true;
    const timer = setTimeout(() => semanticApi.search(q, 10).then((r) => live && setRes(r), () => undefined), 450);
    return () => { live = false; clearTimeout(timer); };
  }, [q]);
  const extra = (res?.results ?? []).filter((r) => !shown.includes(r.guid) && get('note', r.guid)?.active).slice(0, 5);
  if (!res || !extra.length) return null;
  return (
    <View style={[st.ai, { borderColor: t.line, backgroundColor: t.panel }]} accessibilityLabel={SEMANTIC_LABEL[res.mode]}>
      <View style={st.aiRow}><Orbit size={14} color={t.accent} /><Text style={{ color: t.ink3, fontSize: 12, fontWeight: '600' }}>{SEMANTIC_LABEL[res.mode]}</Text></View>
      {extra.map((r) => (
        <Pressable key={r.guid} onPress={() => openNote(r.guid, query)} style={{ paddingVertical: 4 }}>
          <Text style={{ color: t.ink, fontSize: 14, fontWeight: '600' }} numberOfLines={1}>{r.title || '제목 없음'}</Text>
          {r.snippet ? <Text style={{ color: t.ink2, fontSize: 12 }} numberOfLines={1}>{r.snippet}</Text> : null}
        </Pressable>
      ))}
    </View>
  );
}

/** AI 검색 (명세 ⑤ 7-4: Standard │ AI-Powered). 누르면 서버가 뜻에 맞는 노트를 고르고 짧게 답한다 */
function AiSearch({ query }: { query: string }) {
  const t = useTheme();
  const [state, setState] = useState<{ busy: boolean; result?: AiSearchResult; error?: string } | null>(null);
  useEffect(() => setState(null), [query]);
  const run = async () => {
    setState({ busy: true });
    try {
      setState({ busy: false, result: await aiApi.search(query) });
    } catch (e) {
      setState({ busy: false, error: e instanceof Error ? e.message : String(e) });
    }
  };
  return (
    <View style={[st.ai, { borderColor: t.line, backgroundColor: t.panel }]}>
      {!state ? (
        <Pressable onPress={run} accessibilityRole="button" accessibilityLabel="AI로 찾기" style={st.aiRow}>
          <Sparkles size={16} color={t.primary} />
          <Text style={{ color: t.ink, fontSize: 14, flex: 1 }}>AI로 찾기 <Text style={{ color: t.ink3 }}>— 뜻으로 찾고 답도 알려 줍니다</Text></Text>
        </Pressable>
      ) : state.busy ? (
        <View style={st.aiRow}><ActivityIndicator size="small" color={t.ink2} /><Text style={{ color: t.ink2, fontSize: 14 }}>노트를 읽고 찾는 중…</Text></View>
      ) : state.error ? (
        <Pressable onPress={run} style={st.aiRow}><Text style={{ color: t.danger, fontSize: 14, flex: 1 }}>{state.error} <Text style={{ color: t.accent }}>다시</Text></Text></Pressable>
      ) : (
        <View style={{ gap: 6 }}>
          <View style={st.aiRow}><Sparkles size={14} color={t.primary} /><Text style={{ color: t.ink3, fontSize: 12, fontWeight: '600' }}>AI 검색</Text></View>
          {state.result?.answer ? <Text style={{ color: t.ink, fontSize: 14, lineHeight: 20 }}>{state.result.answer}</Text> : null}
          {state.result?.results.map((r) => (
            <Pressable key={r.guid} onPress={() => get('note', r.guid) && openNote(r.guid, query)} style={{ paddingVertical: 4, opacity: get('note', r.guid) ? 1 : 0.5 }}>
              <Text style={{ color: t.ink, fontSize: 14, fontWeight: '600' }} numberOfLines={1}>{r.title}</Text>
              {r.reason ? <Text style={{ color: t.ink2, fontSize: 12 }} numberOfLines={1}>{r.reason}</Text> : null}
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  ai: { marginHorizontal: 12, marginTop: 10, marginBottom: 4, borderWidth: 1, borderRadius: 10, padding: 12 },
  aiRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  box: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 21, paddingHorizontal: 14, height: 42 },
  input: { flex: 1, minWidth: 0, fontSize: 16, paddingVertical: 0 },
  examples: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 16 },
  example: { borderWidth: 1, borderStyle: 'dashed', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
});
