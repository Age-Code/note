/**
 * 노트 댓글 (휴대폰) — 웹과 같은 src/core/comments(CommentApi)로 서버의 댓글을 읽고 쓴다.
 * 내 노트(서버에 올라간 뒤)와 나와 공유된 노트에서 연다. 본문의 글을 골라 다는 댓글은 웹에서 달고, 여기서는 인용으로 보여 준다.
 * 실시간 알림 대신 화면에 돌아올 때와 20초마다 다시 읽는다(당겨서 새로 고침도).
 * 이모지 반응: 댓글 메뉴 '반응 달기'로 단다. 웹에서 본문 글에 단 반응도 위에 모아 보여 주고, 칩을 누르면 내 반응을 켜고 끈다.
 */
import { KAV_BEHAVIOR, useBottomGap } from '../../lib/keyboard';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { MessageSquare, MoreHorizontal, Send, X } from 'lucide-react-native';
import { commentReactions, MAX_COMMENT, quoteReactions, threads, type CommentList, type NoteComment, type ReactionChip } from '@core/comments';
import { EmojiSheet } from '../../ui/EmojiSheet';
import { authMessage } from '../../lib/server';
import { commentApi } from '../../lib/share';
import { relDate } from '../../lib/format';
import { useTheme } from '../../lib/theme';
import { confirm, prompt, sheet, toast } from '../../ui/dialogs';
import { Empty, Header } from '../../ui/kit';

const REFRESH = 20_000;

export default function CommentsScreen() {
  const { guid, owner, title } = useLocalSearchParams<{ guid: string; owner: string; title?: string }>();
  const t = useTheme();
  const bottomGap = useBottomGap();
  const [data, setData] = useState<CommentList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [body, setBody] = useState('');
  const [replyTo, setReplyTo] = useState<NoteComment | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState<null | { quote: string } | { commentId: string }>(null);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);

  const load = useCallback(async () => {
    try {
      setData(await commentApi.list(owner, guid));
      setError(null);
    } catch (e) {
      setError(authMessage(e));
    }
  }, [owner, guid]);

  useFocusEffect(useCallback(() => {
    void load();
    const id = setInterval(() => void load(), REFRESH);
    return () => clearInterval(id);
  }, [load]));

  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await f();
      await load();
      return true;
    } catch (e) {
      toast(authMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    const b = body.trim();
    if (!b || busy) return;
    if (await run(() => commentApi.add(owner, guid, b, { parentId: replyTo?.id ?? null }))) {
      setBody('');
      setReplyTo(null);
    }
  };

  useEffect(() => { if (replyTo) input.current?.focus(); }, [replyTo]);

  const actions = (c: NoteComment, top: NoteComment) => {
    const canResolve = !!data && (data.canResolve || top.mine);
    const items = [
      { label: '답글', onPress: () => setReplyTo(top) },
      { label: '반응 달기', onPress: () => setPicking({ commentId: c.id }) },
      ...(canResolve && c.id === top.id
        ? [{ label: top.resolved ? '다시 열기' : '해결', onPress: () => void run(() => commentApi.resolve(owner, guid, top.id, !top.resolved)) }]
        : []),
      ...(c.mine
        ? [{
            label: '고치기',
            onPress: async () => {
              const v = await prompt({ title: '댓글 고치기', value: c.body, ok: '저장' });
              if (v != null && v.trim()) await run(() => commentApi.edit(owner, guid, c.id, v.trim()));
            },
          }]
        : []),
      ...(c.mine || data?.role === 'owner'
        ? [{
            label: '지우기',
            danger: true,
            onPress: async () => {
              if (await confirm({ title: '댓글을 지울까요?', message: c.id === top.id ? '답글도 함께 지워집니다.' : undefined, ok: '지우기', danger: true })) {
                await run(() => commentApi.remove(owner, guid, c.id));
              }
            },
          }]
        : []),
    ];
    void sheet(items, c.body.slice(0, 40));
  };

  const list = data ? threads(data.comments) : [];
  const open = list.filter((x) => !x.top.resolved).length;

  const Item = ({ c, top, reply }: { c: NoteComment; top: NoteComment; reply?: boolean }) => (
    <Pressable onLongPress={() => actions(c, top)} style={reply ? [s.reply, { borderLeftColor: t.line }] : undefined}>
      <View style={s.meta}>
        <Text style={[s.author, { color: t.ink }]} numberOfLines={1}>{c.mine ? '나' : c.authorEmail}</Text>
        <Text style={{ color: t.ink3, fontSize: 12 }}>{relDate(c.created)}</Text>
        <View style={{ flex: 1 }} />
        <Pressable onPress={() => actions(c, top)} hitSlop={10} accessibilityRole="button" accessibilityLabel="댓글 메뉴">
          <MoreHorizontal size={18} color={t.ink3} />
        </Pressable>
      </View>
      <Text style={{ color: t.body, fontSize: 15, lineHeight: 21 }}>{c.body}</Text>
      <Chips chips={commentReactions(data?.reactions, c.id)} onToggle={(e) => void run(() => commentApi.react(owner, guid, e, { commentId: c.id }))} />
    </Pressable>
  );

  const Chips = ({ chips, onToggle, onAdd }: { chips: ReactionChip[]; onToggle(e: string): void; onAdd?(): void }) => chips.length === 0 ? null : (
    <View style={s.chips} accessibilityLabel="반응">
      {chips.map((c) => (
        <Pressable key={c.emoji} onPress={() => onToggle(c.emoji)} accessibilityRole="button" accessibilityState={{ selected: c.mine }}
          accessibilityLabel={`${c.emoji} ${c.count}, ${c.people.map((p) => p.split('@')[0]).join(', ')}`}
          style={[s.chip, { backgroundColor: c.mine ? t.primary + '26' : t.surface, borderColor: c.mine ? t.primary : t.line }]}>
          <Text style={{ fontSize: 15 }}>{c.emoji}</Text>
          <Text style={{ color: c.mine ? t.ink : t.ink2, fontSize: 13 }}>{c.count}</Text>
        </Pressable>
      ))}
      {onAdd && (
        <Pressable onPress={onAdd} accessibilityRole="button" accessibilityLabel="반응 추가" style={[s.chip, { borderColor: t.line }]}>
          <Text style={{ color: t.ink2, fontSize: 13 }}>＋</Text>
        </Pressable>
      )}
    </View>
  );
  const quoteGroups = quoteReactions(data?.reactions);

  return (
    <KeyboardAvoidingView behavior={KAV_BEHAVIOR} style={{ flex: 1, backgroundColor: t.panel }}>
      <Header back title="댓글" sub={title ? `${title}${open ? ` · 열린 대화 ${open}개` : ''}` : open ? `열린 대화 ${open}개` : undefined} />
      {error && !data ? (
        <Empty title="댓글을 불러오지 못했습니다" body={error} />
      ) : !data ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={t.accent} />
      ) : (
        <FlatList
          data={list}
          keyExtractor={(x) => x.top.id}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
          ListHeaderComponent={quoteGroups.length ? (
            <View style={[s.thread, { borderBottomColor: t.line }]} accessibilityLabel="글에 단 반응">
              <Text style={{ color: t.ink2, fontSize: 13, fontWeight: '600' }}>글에 단 반응</Text>
              {quoteGroups.map((g) => (
                <View key={g.quote} style={{ gap: 4 }}>
                  <View style={[s.quote, { borderLeftColor: t.line, backgroundColor: t.surface }]}>
                    <Text style={{ color: t.ink2, fontSize: 13 }} numberOfLines={1}>{g.quote}</Text>
                  </View>
                  <Chips chips={g.chips} onToggle={(e) => void run(() => commentApi.react(owner, guid, e, { quote: g.quote }))} onAdd={() => setPicking({ quote: g.quote })} />
                </View>
              ))}
            </View>
          ) : undefined}
          ListEmptyComponent={<Empty icon={<MessageSquare size={40} color={t.ink3} />} title="아직 댓글이 없습니다" body="아래에 의견을 남기면 노트를 함께 보는 사람에게 보입니다." />}
          renderItem={({ item: { top, replies } }) => (
            <View style={[s.thread, { borderBottomColor: t.line, opacity: top.resolved ? 0.6 : 1 }]} accessibilityLabel={top.resolved ? '해결된 대화' : '대화'}>
              {top.quote ? (
                <View style={[s.quote, { borderLeftColor: t.primary, backgroundColor: t.surface }]}>
                  <Text style={{ color: t.ink2, fontSize: 13 }} numberOfLines={2}>{top.quote}</Text>
                </View>
              ) : null}
              <Item c={top} top={top} />
              {replies.map((r) => <Item key={r.id} c={r} top={top} reply />)}
              <View style={s.foot}>
                {top.resolved && <Text style={{ color: t.ink3, fontSize: 12 }}>해결됨{top.resolvedBy ? ` · ${top.resolvedBy}` : ''}</Text>}
                <Pressable onPress={() => setReplyTo(top)} hitSlop={8} accessibilityRole="button">
                  <Text style={{ color: t.ink2, fontSize: 13, fontWeight: '600' }}>답글</Text>
                </Pressable>
              </View>
            </View>
          )}
        />
      )}
      <EmojiSheet visible={!!picking} onClose={() => setPicking(null)}
        onPick={(e) => { const at = picking; setPicking(null); if (at) void run(() => commentApi.react(owner, guid, e, at)); }} />
      {data && (
        <View style={[s.composer, { borderTopColor: t.line, backgroundColor: t.panel, paddingBottom: 12 + bottomGap }]}>
          {replyTo && (
            <View style={s.replying}>
              <Text style={{ color: t.ink2, fontSize: 12, flex: 1 }} numberOfLines={1}>
                {replyTo.mine ? '내 댓글' : replyTo.authorEmail}에 답글{replyTo.resolved ? ' · 대화가 다시 열립니다' : ''}
              </Text>
              <Pressable onPress={() => setReplyTo(null)} hitSlop={8} accessibilityLabel="답글 취소"><X size={14} color={t.ink3} /></Pressable>
            </View>
          )}
          <View style={s.row}>
            <TextInput
              ref={input}
              value={body}
              onChangeText={setBody}
              maxLength={MAX_COMMENT}
              multiline
              placeholder={replyTo ? '답글 남기기' : '댓글 남기기'}
              placeholderTextColor={t.ink3}
              accessibilityLabel={replyTo ? '답글' : '새 댓글'}
              style={[s.input, { color: t.ink, borderColor: t.line, backgroundColor: t.app }]}
            />
            <Pressable
              onPress={() => void send()}
              disabled={!body.trim() || busy}
              accessibilityRole="button"
              accessibilityLabel="남기기"
              style={[s.send, { backgroundColor: t.primary, opacity: !body.trim() || busy ? 0.4 : 1 }]}
            >
              <Send size={18} color={t.onPrimary} />
            </Pressable>
          </View>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  thread: { paddingHorizontal: 18, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, gap: 8 },
  quote: { borderLeftWidth: 3, borderRadius: 4, paddingHorizontal: 8, paddingVertical: 5 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 },
  author: { fontSize: 13, fontWeight: '700', flexShrink: 1 },
  reply: { borderLeftWidth: 2, paddingLeft: 10, marginLeft: 2 },
  foot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  composer: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 12, gap: 6 },
  replying: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 4 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  input: { flex: 1, minHeight: 40, maxHeight: 120, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 28, paddingHorizontal: 9, borderRadius: 14, borderWidth: 1 },
  send: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});
