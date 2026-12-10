/**
 * 이모지 고르기 (휴대폰) — 웹 EmojiPicker와 같은 묶음(@core/emojiData): 위 검색 '이모지 검색…', 묶음별 8열.
 * 아래에서 올라오는 창으로 띄우고, 고르면 onPick 뒤 닫힌다.
 */
import { useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Search } from 'lucide-react-native';
import { EMOJI_GROUPS } from '@core/emojiData';
import { useTheme } from '../lib/theme';

const COLS = 8;
type Row = { key: string; head?: string; items?: [string, string][] };

export function EmojiSheet({ visible, onPick, onClose }: { visible: boolean; onPick(emoji: string): void; onClose(): void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState('');
  const rows = useMemo<Row[]>(() => {
    const term = q.trim().toLocaleLowerCase();
    const groups = term
      ? [{ name: '검색 결과', items: EMOJI_GROUPS.flatMap((g) => g.items).filter(([, n]) => term.split(/\s+/).every((w) => n.toLocaleLowerCase().includes(w))).slice(0, 200) }]
      : EMOJI_GROUPS;
    const out: Row[] = [];
    for (const g of groups) {
      if (!g.items.length) continue;
      out.push({ key: `h-${g.name}`, head: g.name });
      for (let i = 0; i < g.items.length; i += COLS) out.push({ key: `${g.name}-${i}`, items: g.items.slice(i, i + COLS) });
    }
    return out;
  }, [q]);
  const close = () => { setQ(''); onClose(); };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <Pressable style={s.backdrop} onPress={close} accessibilityLabel="닫기" />
      <View style={[s.sheet, { backgroundColor: t.panel, paddingBottom: insets.bottom + 8 }]} accessibilityLabel="이모지 고르기">
        <View style={[s.search, { borderColor: t.line, backgroundColor: t.app }]}>
          <Search size={16} color={t.ink3} />
          <TextInput value={q} onChangeText={setQ} placeholder="이모지 검색…" placeholderTextColor={t.ink3} accessibilityLabel="이모지 검색"
            style={{ flex: 1, color: t.ink, fontSize: 15, paddingVertical: 8 }} />
        </View>
        <FlatList
          data={rows}
          keyExtractor={(r) => r.key}
          initialNumToRender={14}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<Text style={{ color: t.ink3, padding: 16 }}>맞는 이모지가 없습니다</Text>}
          renderItem={({ item }) => item.head ? (
            <Text style={[s.head, { color: t.ink2 }]}>{item.head}</Text>
          ) : (
            <View style={s.row}>
              {item.items!.map(([e, n]) => (
                <Pressable key={e} onPress={() => { setQ(''); onPick(e); }} accessibilityRole="button" accessibilityLabel={n.split(' ')[0] || e} style={s.cell}>
                  <Text style={s.emoji}>{e}</Text>
                </Pressable>
              ))}
            </View>
          )}
        />
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: { height: '55%', borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingHorizontal: 12, paddingTop: 12 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, marginBottom: 4 },
  head: { fontSize: 13, fontWeight: '600', paddingTop: 12, paddingBottom: 6, paddingHorizontal: 4 },
  row: { flexDirection: 'row' },
  cell: { width: `${100 / COLS}%`, aspectRatio: 1, alignItems: 'center', justifyContent: 'center' },
  emoji: { fontSize: 26 },
});
