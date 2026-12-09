/**
 * AI 정리 비서 (휴대폰) — 최근 고친 노트(최대 30개)에 노트북·태그·제목을 제안하고, 고른 것만 적용한다.
 * 웹 src/ui/ai/OrganizeDialog.tsx와 같은 서버 API(/api/ai/organize).
 */
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Check, Sparkles, Square } from 'lucide-react-native';
import { ORGANIZE_MAX, type OrganizeSuggestion } from '@core/ai';
import { aiApi, refreshAi } from '../lib/ai';
import { authMessage, sync } from '../lib/server';
import { activeNotes, addTagToNote, all, createNotebook, get, moveNote, updateNoteTitle } from '../lib/store';
import { useTheme } from '../lib/theme';
import { toast } from '../ui/dialogs';
import { Button } from '../ui/form';
import { Empty, Header } from '../ui/kit';

export default function OrganizeScreen() {
  const t = useTheme();
  const [list, setList] = useState<OrganizeSuggestion[] | null>(null);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      await sync.syncNow();
      const guids = activeNotes().filter((n) => n.usn > 0).sort((a, b) => b.updated - a.updated).slice(0, ORGANIZE_MAX).map((n) => n.guid);
      if (!guids.length) throw new Error('아직 서버에 올라간 노트가 없습니다. 동기화가 끝난 뒤 다시 시도하세요.');
      const r = await aiApi.organize(guids);
      if (!live) return;
      setList(r.suggestions);
      setPick(new Set(r.suggestions.map((s) => s.guid)));
    })().catch((e) => live && setError(authMessage(e))).finally(() => void refreshAi(true));
    return () => { live = false; };
  }, []);

  const apply = () => {
    if (!list) return;
    let n = 0;
    try {
      for (const s of list.filter((x) => pick.has(x.guid))) {
        const note = get('note', s.guid);
        if (!note) continue;
        if (s.notebook) {
          const key = s.notebook.name.toLocaleLowerCase();
          const nb = (s.notebook.guid && get('notebook', s.notebook.guid)?.guid) || all('notebook').find((x) => x.name.toLocaleLowerCase() === key)?.guid || createNotebook(s.notebook.name).guid;
          if (nb !== note.notebookGuid) moveNote(s.guid, nb);
        }
        for (const tag of s.tags) addTagToNote(s.guid, tag.name);
        if (s.newTitle) updateNoteTitle(s.guid, s.newTitle);
        n++;
      }
      toast(`노트 ${n}개를 정리했습니다.`);
      router.back();
    } catch (e) {
      toast(authMessage(e));
    }
  };

  const toggle = (g: string) => setPick((p) => { const q = new Set(p); if (q.has(g)) q.delete(g); else q.add(g); return q; });

  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <Header back title="AI 정리 비서" sub={`최근 노트 ${ORGANIZE_MAX}개까지`} />
      {error ? (
        <Empty title="정리하지 못했습니다" body={error} />
      ) : !list ? (
        <View style={{ alignItems: 'center', gap: 10, marginTop: 40 }}>
          <ActivityIndicator color={t.accent} />
          <Text style={{ color: t.ink2 }}>노트를 읽고 정리할 곳을 찾는 중…</Text>
        </View>
      ) : !list.length ? (
        <Empty icon={<Sparkles size={40} color={t.ink3} />} title="바꿀 것이 없습니다" body="이미 잘 정리돼 있어요." />
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16, gap: 4 }}>
          {list.map((s) => {
            const on = pick.has(s.guid);
            return (
              <Pressable key={s.guid} onPress={() => toggle(s.guid)} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`${s.title || '제목 없음'} 제안 적용`} style={[st.row, { borderColor: t.line }]}>
                {on ? <Check size={20} color={t.primary} /> : <Square size={20} color={t.ink3} />}
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={{ color: t.ink, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>
                    {s.title || '제목 없음'}{s.newTitle ? <Text style={{ color: t.accent }}>{`  →  ${s.newTitle}`}</Text> : null}
                  </Text>
                  <View style={st.chips}>
                    {s.notebook ? <Text style={[st.chip, { color: t.ink, backgroundColor: t.app }]}>{`📒 ${s.notebook.name}${s.notebook.guid ? '' : ' · 새 노트북'}`}</Text> : null}
                    {s.tags.map((tag) => <Text key={tag.name} style={[st.chip, { color: t.ink, backgroundColor: t.app }]}>{`#${tag.name}${tag.guid ? '' : ' · 새 태그'}`}</Text>)}
                  </View>
                  {s.reason ? <Text style={{ color: t.ink3, fontSize: 12 }}>{s.reason}</Text> : null}
                </View>
              </Pressable>
            );
          })}
          <View style={{ height: 8 }} />
          <Button title={`고른 ${pick.size}개 적용`} disabled={!pick.size} onPress={apply} />
        </ScrollView>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', gap: 12, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, alignItems: 'flex-start' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { fontSize: 12, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, overflow: 'hidden' },
});
