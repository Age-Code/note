/**
 * AI 비서 (휴대폰) — 웹 src/ui/ai/AssistantPanel.tsx와 같은 서버 API(/api/ai/chat).
 * 내 노트를 바탕으로 묻고 답한다. 'AI가 기억할 것'과 저장한 프롬프트는 공용 설정(pref 'settings')을 같이 쓴다.
 */
import { KAV_BEHAVIOR, useBottomGap } from '../lib/keyboard';
import { useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { Bot, FilePlus2, Send, Trash2 } from 'lucide-react-native';
import type { ChatMessage } from '@core/ai';
import { appSettings } from '@core/settings';
import { textToDoc } from '@core/textDoc';
import { aiApi, refreshAi } from '../lib/ai';
import { authMessage, getSession, sync } from '../lib/server';
import { createNote, getPref } from '../lib/store';
import { useTheme } from '../lib/theme';
import { toast } from '../ui/dialogs';
import { Header } from '../ui/kit';

// 대화는 로그인한 사람별로만 남긴다 — 로그아웃 뒤 같은 기기의 다른 계정에 보이지 않게
let kept: { who: string | null; msgs: ChatMessage[] } = { who: null, msgs: [] };
const keptFor = (who: string | null) => (kept.who === who ? kept.msgs : (kept = { who, msgs: [] }).msgs);

export default function AssistantScreen() {
  const t = useTheme();
  const bottomGap = useBottomGap();
  const [msgs, setMsgs] = useState<ChatMessage[]>(() => keptFor(getSession()?.user.id ?? null));
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const scroll = useRef<{ scrollToEnd(o?: { animated?: boolean }): void } | null>(null);
  const s = appSettings(getPref('settings'));

  const update = (m: ChatMessage[]) => { kept = { who: getSession()?.user.id ?? null, msgs: m }; setMsgs(m); };

  const send = async (text = input) => {
    const q = text.trim();
    if (!q || busy) return;
    const next = [...msgs, { role: 'user' as const, content: q }];
    update(next);
    setInput('');
    setBusy(true);
    try {
      await sync.syncNow().catch(() => undefined);
      const r = await aiApi.chat(next, { memory: s.aiMemory ?? [] });
      update([...next, { role: 'assistant', content: r.answer, sources: r.sources }]);
    } catch (e) {
      toast(authMessage(e));
      update(msgs);
      setInput(q);
    } finally {
      setBusy(false);
      void refreshAi(true);
    }
  };

  const save = (m: ChatMessage, i: number) => {
    const q = msgs[i - 1]?.role === 'user' ? msgs[i - 1].content : '';
    const n = createNote(undefined, { title: q.trim().split('\n')[0].slice(0, 60) || 'AI 비서 답', content: textToDoc(m.content) });
    toast('새 노트로 저장했습니다.');
    router.push(`/note/${n.guid}`);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.panel }} behavior={KAV_BEHAVIOR}>
      <Header back title="AI 비서" right={msgs.length ? <Pressable accessibilityLabel="새 대화" onPress={() => update([])} hitSlop={10}><Trash2 size={20} color={t.ink2} /></Pressable> : undefined} />
      <ScrollView ref={scroll as never} contentContainerStyle={{ padding: 16, gap: 12 }} onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}>
        {!msgs.length && (
          <View style={{ alignItems: 'center', gap: 10, marginTop: 30 }}>
            <Bot size={40} color={t.ink3} />
            <Text style={{ color: t.ink2, textAlign: 'center' }}>내 노트를 바탕으로 묻고, 쓰고, 정리해 보세요.</Text>
            {['지난 회의에서 정한 일이 뭐였지?', '여행 준비물 목록을 만들어 줘'].map((x) => (
              <Pressable key={x} onPress={() => void send(x)} style={[st.chip, { borderColor: t.line }]}><Text style={{ color: t.ink2, fontSize: 13 }}>{x}</Text></Pressable>
            ))}
          </View>
        )}
        {msgs.map((m, i) => m.role === 'user' ? (
          <View key={i} style={[st.user, { backgroundColor: t.primary + '1A' }]}><Text style={{ color: t.ink, fontSize: 15 }}>{m.content}</Text></View>
        ) : (
          <View key={i} style={{ gap: 6 }}>
            <Text selectable style={{ color: t.ink, fontSize: 15, lineHeight: 22 }}>{m.content}</Text>
            {!!m.sources?.length && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {m.sources.map((x) => (
                  <Pressable key={x.guid} onPress={() => router.push(`/note/${x.guid}`)} style={[st.chip, { borderColor: t.line }]}><Text style={{ color: t.accent, fontSize: 13 }} numberOfLines={1}>📄 {x.title || '제목 없음'}</Text></Pressable>
                ))}
              </View>
            )}
            <Pressable onPress={() => save(m, i)} accessibilityLabel="노트로 저장" style={{ flexDirection: 'row', gap: 4, alignItems: 'center' }}>
              <FilePlus2 size={14} color={t.ink3} /><Text style={{ color: t.ink3, fontSize: 13 }}>노트로 저장</Text>
            </Pressable>
          </View>
        ))}
        {busy && <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}><ActivityIndicator color={t.accent} /><Text style={{ color: t.ink3 }}>노트를 살펴보는 중…</Text></View>}
      </ScrollView>
      {(s.prompts?.length ?? 0) > 0 && (
        <ScrollView horizontal style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 12, paddingBottom: 6 }} showsHorizontalScrollIndicator={false}>
          {s.prompts!.map((p) => (
            <Pressable key={p.id} onPress={() => setInput(p.text)} style={[st.chip, { borderColor: t.line }]}><Text style={{ color: t.ink2, fontSize: 13 }}>{p.name}</Text></Pressable>
          ))}
        </ScrollView>
      )}
      <View style={[st.bar, { borderColor: t.line, backgroundColor: t.app, paddingBottom: 10 + bottomGap }]}>
        <TextInput value={input} onChangeText={setInput} placeholder="노트에 대해 물어보세요" placeholderTextColor={t.ink3} multiline maxLength={8000} accessibilityLabel="AI 비서에게 묻기"
          style={[st.input, { color: t.ink, borderColor: t.line, backgroundColor: t.panel }]} />
        <Pressable accessibilityLabel="보내기" disabled={!input.trim() || busy} onPress={() => void send()} style={[st.send, { backgroundColor: t.primary, opacity: !input.trim() || busy ? 0.5 : 1 }]}><Send size={18} color="#fff" /></Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const st = StyleSheet.create({
  user: { alignSelf: 'flex-end', maxWidth: '85%', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, maxWidth: 260 },
  bar: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: 10, borderTopWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, minHeight: 42, maxHeight: 140, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, fontSize: 15 },
  send: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
});
