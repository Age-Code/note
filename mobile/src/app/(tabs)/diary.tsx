/**
 * 일기 (웹 일기 화면의 휴대폰판): 찾기 · 오늘의 추억(지난해 같은 날) · 달마다 묶은 타임라인(대표 사진·날짜·장소·날씨·동행).
 * 오른쪽 아래 버튼 = 새 일기(지금 시각, '일기' 노트북). 화면을 열면 좌표만 있는 일기의 장소 이름·날씨를 서버에 물어 채운다.
 */
import { useEffect, useMemo, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { MapPin, NotebookPen, Search, Users, X } from 'lucide-react-native';
import { autoTitle, dayKey, formatDiaryDate, throwbacks, weatherLine, type DiaryNote } from '@core/diary';
import { createDiary, useVersion } from '../../lib/store';
import { listDiaries, sweepMissing } from '../../lib/diary';
import { useTheme } from '../../lib/theme';
import { EmptyState, Fab, openNote, thumbOf } from '../../ui/kit';
import { CountLine, TabHeader } from '../../ui/TopBar';
import { useHideOnScroll, useListPad } from '../../ui/nav';

export const diaryTitle = (n: DiaryNote) => n.title || autoTitle(n.diary) || '일기';

export function newDiary() {
  const n = createDiary();
  router.push({ pathname: '/note/[guid]', params: { guid: n.guid, fresh: '1' } });
}

const monthKey = (t: number) => { const d = new Date(t); return `${d.getFullYear()}년 ${d.getMonth() + 1}월`; };

export default function DiaryScreen() {
  const v = useVersion();
  const t = useTheme();
  const hide = useHideOnScroll();
  const pad = useListPad();
  const [q, setQ] = useState('');
  const all = useMemo(() => listDiaries(), [v]);
  useEffect(() => { void sweepMissing(all); }, [all.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return all;
    return all.filter((n) => [n.title, n.contentText, n.diary.placeName, ...(Array.isArray(n.diary.people) ? n.diary.people : []), dayKey(n.diary.occurredAt)]
      .some((x) => typeof x === 'string' && x.toLowerCase().includes(s)));
  }, [all, q]);
  const memories = useMemo(() => (q ? [] : throwbacks(all)), [all, q]);
  const groups = useMemo(() => {
    const out: { month: string; list: DiaryNote[] }[] = [];
    for (const n of shown) {
      const m = monthKey(n.diary.occurredAt);
      if (out[out.length - 1]?.month === m) out[out.length - 1].list.push(n);
      else out.push({ month: m, list: [n] });
    }
    return out;
  }, [shown]);

  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <TabHeader />
      <ScrollView contentContainerStyle={{ paddingBottom: pad }} keyboardShouldPersistTaps="handled" {...hide}>
        <Text style={[st.big, { color: t.ink }]}>일기</Text>
        <View style={[st.search, { backgroundColor: t.surface }]}>
          <Search size={17} color={t.ink3} />
          <TextInput value={q} onChangeText={setQ} placeholder="일기 찾기 (글·장소·사람·날짜)" placeholderTextColor={t.ink3} accessibilityLabel="일기 찾기"
            style={{ flex: 1, color: t.ink, fontSize: 15, paddingVertical: 8 }} returnKeyType="search" />
          {q ? <Pressable onPress={() => setQ('')} accessibilityLabel="찾기 지우기" hitSlop={8}><X size={17} color={t.ink3} /></Pressable> : null}
        </View>
        {memories.length ? (
          <View style={{ marginTop: 14 }}>
            <Text style={[st.section, { color: t.ink2 }]}>오늘의 추억</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingHorizontal: 17 }}>
              {memories.map(({ years, note }) => {
                const img = thumbOf(note);
                return (
                  <Pressable key={note.guid} onPress={() => openNote(note.guid)} accessibilityRole="button" accessibilityLabel={`${years}년 전 오늘, ${diaryTitle(note)}`}
                    style={[st.memory, { backgroundColor: t.surface }]}>
                    {img ? <Image source={{ uri: img }} style={st.memoryImg} /> : null}
                    <Text style={{ color: t.accent, fontSize: 12, fontWeight: '600' }}>{years}년 전 오늘</Text>
                    <Text style={{ color: t.ink, fontSize: 14 }} numberOfLines={1}>{diaryTitle(note)}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}
        {all.length ? <CountLine>{q ? `찾은 일기 ${shown.length}개` : `일기 ${all.length}개`}</CountLine> : null}
        {groups.map((g) => (
          <View key={g.month}>
            <Text style={[st.month, { color: t.ink2 }]}>{g.month}</Text>
            {g.list.map((n) => <Row key={n.guid} n={n} />)}
          </View>
        ))}
        {!all.length ? (
          <EmptyState title="아직 일기가 없어요" body="여행이나 하루를 사진과 함께 남겨 보세요. 사진의 촬영 시각·위치로 날짜와 장소를 채우고, 그날 날씨도 찾아 둡니다."
            action="첫 일기 쓰기" color={t.accent} onAction={newDiary}
            icon={<View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><NotebookPen size={56} color={t.accent} /></View>} />
        ) : null}
      </ScrollView>
      <Fab onPress={newDiary} label="새 일기" color={t.accent} icon={<NotebookPen size={24} color="#fff" />} />
    </View>
  );
}

function Row({ n }: { n: DiaryNote }) {
  const t = useTheme();
  const img = thumbOf(n);
  const d = n.diary;
  const people = Array.isArray(d.people) ? d.people : [];
  return (
    <Pressable onPress={() => openNote(n.guid)} accessibilityRole="button" accessibilityLabel={`${formatDiaryDate(d.occurredAt, false)} ${diaryTitle(n)}`}
      style={({ pressed }) => [st.row, { borderBottomColor: t.line, backgroundColor: pressed ? t.surface : t.panel }]}>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text style={{ color: t.ink3, fontSize: 12.5 }}>{formatDiaryDate(d.occurredAt)}</Text>
        <Text style={{ color: t.ink, fontSize: 16, fontWeight: '600' }} numberOfLines={1}>{diaryTitle(n)}</Text>
        {n.contentText.trim() ? <Text style={{ color: t.ink2, fontSize: 14 }} numberOfLines={2}>{n.contentText.trim()}</Text> : null}
        <View style={st.meta}>
          {d.placeName ? <View style={st.metaItem}><MapPin size={12} color={t.ink3} /><Text style={[st.metaText, { color: t.ink3 }]} numberOfLines={1}>{d.placeName}</Text></View> : null}
          {d.weather ? <Text style={[st.metaText, { color: t.ink3 }]}>{weatherLine(d.weather)}</Text> : null}
          {people.length ? <View style={st.metaItem}><Users size={12} color={t.ink3} /><Text style={[st.metaText, { color: t.ink3 }]} numberOfLines={1}>{people.join(', ')}</Text></View> : null}
        </View>
      </View>
      {img ? <Image source={{ uri: img }} style={st.thumb} accessibilityIgnoresInvertColors /> : null}
    </Pressable>
  );
}

const st = StyleSheet.create({
  big: { fontSize: 28, fontWeight: '700', paddingHorizontal: 17, paddingTop: 6 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 17, marginTop: 12, borderRadius: 10, paddingHorizontal: 11 },
  section: { fontSize: 13, fontWeight: '600', paddingHorizontal: 17, marginBottom: 8 },
  memory: { width: 150, borderRadius: 12, padding: 10, gap: 3 },
  memoryImg: { width: 130, height: 80, borderRadius: 8, marginBottom: 4 },
  month: { fontSize: 13, fontWeight: '600', paddingHorizontal: 17, paddingTop: 18, paddingBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 17, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  meta: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 2 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 3, maxWidth: '70%' },
  metaText: { fontSize: 12.5 },
  thumb: { width: 64, height: 64, borderRadius: 8 },
});
