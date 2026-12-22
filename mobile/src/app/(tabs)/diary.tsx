/**
 * 일기 (웹 일기 화면의 휴대폰판): 찾기 · 오늘의 추억(지난해 같은 날) · 달마다 묶은 타임라인(대표 사진·날짜·장소·날씨·동행).
 * 오른쪽 아래 버튼 = 새 일기(지금 시각, '일기' 노트북). 화면을 열면 좌표만 있는 일기의 장소 이름·날씨를 서버에 물어 채운다.
 */
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { router } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import { FileArchive, MapPin, MoreHorizontal, NotebookPen, Search, Users, X } from 'lucide-react-native';
import { autoTitle, dayKey, formatDiaryDate, throwbacks, weatherLine, type DiaryNote } from '@core/diary';
import { createDiary, getSetting, setSetting, useVersion } from '../../lib/store';
import { importJourneyUri, listDiaries, sweepMissing } from '../../lib/diary';
import { useTheme } from '../../lib/theme';
import { EmptyState, Fab, IconBtn, openNote, thumbOf } from '../../ui/kit';
import { CountLine, TabHeader } from '../../ui/TopBar';
import { useHideOnScroll, useListPad } from '../../ui/nav';
import { sheet, toast } from '../../ui/dialogs';
import { DiaryMonth } from '../../ui/DiaryMonth';
import { DiaryMapView } from '../../ui/DiaryMapView';
import { mapPins } from '../../ui/diaryMap';

type Mode = 'timeline' | 'calendar' | 'map';
const MODES: [Mode, string][] = [['timeline', '타임라인'], ['calendar', '달력'], ['map', '지도']];

/** Journey ZIP 고르기 → 가져오기 */
async function importJourneyFlow(setBusy: (m: string | null) => void) {
  const r = await DocumentPicker.getDocumentAsync({ type: ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'], copyToCacheDirectory: true });
  if (r.canceled || !r.assets[0]) return;
  setBusy('ZIP 읽는 중…');
  try {
    const res = await importJourneyUri(r.assets[0].uri, (m) => setBusy(m));
    const more = [
      res.skippedDuplicates ? `이미 가져온 ${res.skippedDuplicates}개는 건너뜀` : '',
      res.missingPhotos ? `ZIP에 없는 사진 ${res.missingPhotos}장` : '',
      res.skippedFiles ? `너무 큰 파일 ${res.skippedFiles}개 건너뜀` : '',
    ].filter(Boolean).join(', ');
    toast(`일기 ${res.entries}개 · 사진 ${res.photos}장을 가져왔습니다${more ? ` (${more})` : ''}`);
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e));
  } finally {
    setBusy(null);
  }
}

export const diaryTitle = (n: DiaryNote) => n.title || autoTitle(n.diary) || '일기';

export function newDiary() {
  const n = createDiary();
  router.push({ pathname: '/note/[guid]', params: { guid: n.guid, fresh: '1' } });
}

const monthKey = (t: number) => { const d = new Date(t); return `${d.getFullYear()}년 ${d.getMonth() + 1}월`; };

/** 한 번에 그리는 일기 수. 수백 개의 줄과 사진을 한꺼번에 그리지 않고 아래로 내려갈 때 이어서 그린다 */
const STEP = 40;

export default function DiaryScreen() {
  const v = useVersion();
  const t = useTheme();
  const hide = useHideOnScroll();
  const pad = useListPad();
  const [q, setQ] = useState('');
  const [mode, setModeState] = useState<Mode>(() => getSetting<Mode>('diaryMode') ?? 'timeline');
  const setMode = (m: Mode) => { setModeState(m); setSetting('diaryMode', m === 'timeline' ? null : m); };
  const [busy, setBusy] = useState<string | null>(null);
  const [day, setDay] = useState(() => dayKey(Date.now()));
  const all = useMemo(() => listDiaries(), [v]);
  useEffect(() => { void sweepMissing(all); }, [all.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return all;
    return all.filter((n) => [n.title, n.contentText, n.diary.placeName, ...(Array.isArray(n.diary.people) ? n.diary.people : []), dayKey(n.diary.occurredAt)]
      .some((x) => typeof x === 'string' && x.toLowerCase().includes(s)));
  }, [all, q]);
  const memories = useMemo(() => (q ? [] : throwbacks(all)), [all, q]);
  const [limit, setLimit] = useState(STEP);
  useEffect(() => setLimit(STEP), [q, mode]);
  const groups = useMemo(() => {
    const out: { month: string; list: DiaryNote[] }[] = [];
    for (const n of shown.slice(0, limit)) {
      const m = monthKey(n.diary.occurredAt);
      if (out[out.length - 1]?.month === m) out[out.length - 1].list.push(n);
      else out.push({ month: m, list: [n] });
    }
    return out;
  }, [shown, limit]);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    hide.onScroll(e);
    const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
    if (limit < shown.length && contentSize.height - contentOffset.y - layoutMeasurement.height < 1200) setLimit((l) => l + STEP);
  };

  const header = (
    <>
      <Text style={[st.big, { color: t.ink }]}>일기</Text>
      <View style={[st.search, { backgroundColor: t.surface }]}>
        <Search size={17} color={t.ink3} />
        <TextInput value={q} onChangeText={setQ} placeholder="일기 찾기 (글·장소·사람·날짜)" placeholderTextColor={t.ink3} accessibilityLabel="일기 찾기"
          style={{ flex: 1, color: t.ink, fontSize: 15, paddingVertical: 8 }} returnKeyType="search" />
        {q ? <Pressable onPress={() => setQ('')} accessibilityLabel="찾기 지우기" hitSlop={8}><X size={17} color={t.ink3} /></Pressable> : null}
      </View>
      <View style={[st.seg, { backgroundColor: t.surface }]} accessibilityRole="tablist">
        {MODES.map(([m, label]) => (
          <Pressable key={m} onPress={() => setMode(m)} accessibilityRole="tab" accessibilityState={{ selected: mode === m }} accessibilityLabel={label}
            style={[st.segItem, mode === m && { backgroundColor: t.panel }]}>
            <Text style={{ color: mode === m ? t.ink : t.ink2, fontSize: 13.5, fontWeight: mode === m ? '600' : '400' }}>{label}</Text>
          </Pressable>
        ))}
      </View>
      {busy ? <View style={st.busy}><ActivityIndicator color={t.accent} /><Text style={{ color: t.ink2, fontSize: 13 }}>{busy}</Text></View> : null}
    </>
  );
  const menu = () => void sheet([
    { label: 'Journey에서 가져오기 (ZIP)…', icon: <FileArchive size={19} color={t.ink} />, onPress: () => void importJourneyFlow(setBusy) },
  ], '일기');
  const dayList = shown.filter((n) => dayKey(n.diary.occurredAt) === day);

  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <TabHeader right={<IconBtn label="일기 메뉴" onPress={menu}><MoreHorizontal size={21} color={t.ink} /></IconBtn>} />
      {mode === 'map' ? (
        <View style={{ flex: 1 }}>
          {header}
          {shown.some((n) => n.diary.lat == null) ? <Text style={[st.note, { color: t.ink3 }]}>장소 좌표가 없는 일기는 지도에 없습니다</Text> : null}
          <View style={[st.mapBox, { marginBottom: pad - 70, borderColor: t.line }]}>
            <DiaryMapView data={mapPins(shown)} onOpen={openNote} dark={t.scheme === 'dark'} />
          </View>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ paddingBottom: pad }} keyboardShouldPersistTaps="handled" {...hide} onScroll={onScroll}>
          {header}
          {mode === 'calendar' ? (
            <>
              <DiaryMonth list={shown} day={day} onDay={setDay} />
              <Text style={[st.month, { color: t.ink2 }]}>{formatDiaryDate(new Date(day + 'T12:00').getTime(), false)}</Text>
              {dayList.length ? dayList.map((n) => <Row key={n.guid} n={n} />) : <Text style={[st.note, { color: t.ink3 }]}>이날 쓴 일기가 없습니다</Text>}
            </>
          ) : (
            <>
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
                <EmptyState title="아직 일기가 없어요" body="여행이나 하루를 사진과 함께 남겨 보세요. 사진의 촬영 시각·위치로 날짜와 장소를 채우고, 그날 날씨도 찾아 둡니다. Journey에서 옮겨 오려면 오른쪽 위 ··· 메뉴."
                  action="첫 일기 쓰기" color={t.accent} onAction={newDiary}
                  icon={<View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><NotebookPen size={56} color={t.accent} /></View>} />
              ) : null}
            </>
          )}
        </ScrollView>
      )}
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
  seg: { flexDirection: 'row', marginHorizontal: 17, marginTop: 10, borderRadius: 9, padding: 3 },
  segItem: { flex: 1, alignItems: 'center', paddingVertical: 6, borderRadius: 7 },
  busy: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 17, paddingTop: 10 },
  mapBox: { flex: 1, marginHorizontal: 12, marginTop: 10, borderRadius: 12, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  note: { fontSize: 13, paddingHorizontal: 17, paddingVertical: 8 },
});
