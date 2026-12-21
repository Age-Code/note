/**
 * 일기 달력 (한 달 격자): 일기가 있는 날은 대표 사진(없으면 점)과 개수, 날을 누르면 아래에 그날 일기.
 * 좌우 화살표로 달을 넘기고 '오늘'로 이번 달.
 */
import { useMemo, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { addDays } from '@core/tasks';
import { dayKey, type DiaryNote } from '@core/diary';
import { useTheme } from '../lib/theme';
import { thumbOf } from './kit';
import { monthGrid } from './MonthGrid';

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

export function DiaryMonth({ list, day, onDay }: { list: DiaryNote[]; day: string; onDay(day: string): void }) {
  const t = useTheme();
  const [ym, setYm] = useState(() => { const [y, m] = day.split('-').map(Number); return { y, m: m - 1 }; });
  const move = (n: number) => setYm((c) => { const d = new Date(c.y, c.m + n, 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  const byDay = useMemo(() => {
    const m = new Map<string, DiaryNote[]>();
    for (const n of list) {
      const k = dayKey(n.diary.occurredAt);
      m.set(k, [...(m.get(k) ?? []), n]);
    }
    return m;
  }, [list]);
  const { first, weeks } = monthGrid(ym.y, ym.m);
  const today = dayKey(Date.now());
  const cells = Array.from({ length: weeks * 7 }, (_, i) => addDays(first, i));
  return (
    <View style={{ paddingHorizontal: 12, paddingTop: 12 }}>
      <View style={st.head}>
        <Pressable onPress={() => move(-1)} accessibilityLabel="지난달" hitSlop={8} style={st.arrow}><ChevronLeft size={20} color={t.ink} /></Pressable>
        <Text style={{ flex: 1, textAlign: 'center', color: t.ink, fontSize: 16, fontWeight: '600' }}>{`${ym.y}년 ${ym.m + 1}월`}</Text>
        <Pressable onPress={() => { const d = new Date(); setYm({ y: d.getFullYear(), m: d.getMonth() }); onDay(today); }} accessibilityLabel="오늘" hitSlop={6}>
          <Text style={{ color: t.accent, fontSize: 13 }}>오늘</Text>
        </Pressable>
        <Pressable onPress={() => move(1)} accessibilityLabel="다음 달" hitSlop={8} style={st.arrow}><ChevronRight size={20} color={t.ink} /></Pressable>
      </View>
      <View style={st.row}>{WEEK.map((w, i) => <Text key={w} style={[st.week, { color: i === 0 ? '#E5484D' : t.ink3 }]}>{w}</Text>)}</View>
      {Array.from({ length: weeks }, (_, w) => (
        <View key={w} style={st.row}>
          {cells.slice(w * 7, w * 7 + 7).map((c) => {
            const k = dayKey(c);
            const d = new Date(c);
            const inMonth = d.getMonth() === ym.m;
            const items = byDay.get(k) ?? [];
            const img = items.length ? items.map(thumbOf).find(Boolean) ?? null : null;
            const sel = k === day;
            return (
              <Pressable key={k} onPress={() => onDay(k)} accessibilityRole="button" accessibilityState={{ selected: sel }}
                accessibilityLabel={`${d.getMonth() + 1}월 ${d.getDate()}일${items.length ? `, 일기 ${items.length}개` : ''}`}
                style={[st.cell, { borderColor: sel ? t.accent : 'transparent', opacity: inMonth ? 1 : 0.35 }]}>
                {img ? <Image source={{ uri: img }} style={StyleSheet.absoluteFill} /> : null}
                <Text style={[st.num, { color: img ? '#fff' : k === today ? t.accent : t.ink, fontWeight: k === today ? '700' : '400' }, img && st.shadow]}>{d.getDate()}</Text>
                {items.length && !img ? <View style={[st.dot, { backgroundColor: t.accent }]} /> : null}
                {items.length > 1 ? <Text style={[st.count, { color: img ? '#fff' : t.ink3 }, img && st.shadow]}>{items.length}</Text> : null}
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 4, marginBottom: 8 },
  arrow: { padding: 4 },
  row: { flexDirection: 'row' },
  week: { flex: 1, textAlign: 'center', fontSize: 12, paddingVertical: 4 },
  cell: { flex: 1, aspectRatio: 1, margin: 1.5, borderRadius: 8, borderWidth: 2, overflow: 'hidden', alignItems: 'center', justifyContent: 'flex-start', paddingTop: 3 },
  num: { fontSize: 13 },
  shadow: { textShadowColor: 'rgba(0,0,0,.7)', textShadowRadius: 3 },
  dot: { width: 6, height: 6, borderRadius: 3, marginTop: 4 },
  count: { position: 'absolute', bottom: 2, right: 5, fontSize: 10.5 },
});
