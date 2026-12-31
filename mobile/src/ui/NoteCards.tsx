/** 가로로 미는 노트 카드 줄 (홈의 '최근 노트', 내 위젯) */
import { noteTitle } from '@core/diary';
import { useMemo, type ReactNode } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import type { Note } from '@core/types';
import { activeNotes, useVersion } from '../lib/store';
import { useTheme } from '../lib/theme';
import { relDate } from '../lib/format';
import { openNote, thumbOf } from './kit';
import { openSection } from './nav';

/** 최근 고친 순서로 10개 */
export const recentNotes = (match?: (n: Note) => boolean): Note[] =>
  (match ? activeNotes().filter(match) : activeNotes()).sort((a, b) => b.updated - a.updated).slice(0, 10);

/** 홈의 '최근 노트 ›': 제목을 누르면 노트 목록. 노트가 하나도 없으면 보이지 않는다 */
export function RecentNotes({ style }: { style?: ViewStyle }) {
  const v = useVersion();
  const t = useTheme();
  const notes = useMemo(() => recentNotes(), [v]);
  if (!notes.length) return null;
  return (
    <View style={style}>
      <Pressable onPress={() => openSection('notes')} accessibilityRole="link" accessibilityLabel="최근 노트 모두 보기" hitSlop={8} style={st.head}>
        <Text style={{ color: t.ink, fontSize: 16, fontWeight: '700' }}>최근 노트</Text>
        <ChevronRight size={18} color={t.accent} />
      </Pressable>
      <Cards>{notes.map((n) => <NoteCard key={n.guid} note={n} />)}</Cards>
    </View>
  );
}

export function Cards({ children }: { children: ReactNode }) {
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 10 }}>{children}</ScrollView>;
}

export function NoteCard({ note }: { note: Note }) {
  const t = useTheme();
  const thumb = thumbOf(note);
  const text = note.contentText.replace(/\s+/g, ' ').trim();
  return (
    <Pressable onPress={() => openNote(note.guid)} accessibilityRole="button" accessibilityLabel={noteTitle(note)}
      style={({ pressed }) => [cardStyle, { backgroundColor: pressed ? t.surface : t.tile }]}>
      <Text style={{ color: t.ink, fontWeight: '700', fontSize: 15 }} numberOfLines={2}>{noteTitle(note)}</Text>
      {thumb ? <Image source={{ uri: thumb }} style={st.thumb} /> : <Text style={{ color: t.ink2, fontSize: 13, marginTop: 6, flex: 1, lineHeight: 19 }} numberOfLines={5}>{text}</Text>}
      <Text style={{ color: t.ink3, fontSize: 12, marginTop: 6 }}>{relDate(note.updated)}</Text>
    </Pressable>
  );
}

/** '새 노트 만들기' 같은 만들기 카드 (가운데 동그라미 + 굵은 글) */
export function MakeCard({ label, icon, onPress }: { label: string; icon: ReactNode; onPress(): void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [cardStyle, st.make, { backgroundColor: pressed ? t.surface : t.tile }]}>
      <View style={[st.plus, { backgroundColor: t.primary }]}>{icon}</View>
      <Text style={{ color: t.ink, fontWeight: '700', fontSize: 15, marginTop: 12, textAlign: 'center' }}>{label}</Text>
    </Pressable>
  );
}

export const cardStyle: ViewStyle = { width: 150, height: 196, borderRadius: 10, padding: 14 };
const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 2, paddingHorizontal: 16, marginBottom: 10 },
  make: { alignItems: 'center', justifyContent: 'center' },
  plus: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  thumb: { flex: 1, borderRadius: 6, marginTop: 6 },
});
