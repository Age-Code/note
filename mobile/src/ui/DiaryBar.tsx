/**
 * 휴대폰 노트 화면의 일기 칸 (웹 ui/diary/DiaryBar의 휴대폰판): 날짜·시각 · 장소 · 날씨 · 함께한 사람 · 기분.
 * 사진을 넣으면 촬영 시각·GPS를 읽어 '적용'할지 묻고, 좌표가 생기면 장소 이름과 그날 날씨를 서버에서 찾는다.
 * 휴대폰 위치(GPS) 권한은 쓰지 않는다 — 위치는 사진이나 장소 찾기로 넣는다.
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CalendarClock, Camera, CloudSun, MapPin, Smile, Users } from 'lucide-react-native';
import { autoTitle, cleanPeople, formatDiaryDate, fromLocalInput, hasCoords, suggestFromPhotos, toLocalInput, weatherLine, type DiaryInfo, type DiaryNote, type PhotoMeta } from '@core/diary';
import { updateDiary } from '../lib/store';
import { diaryApi, fillMissing, newPhotoMetas } from '../lib/diary';
import { online } from '../lib/share';
import { useTheme } from '../lib/theme';
import { prompt, sheet, toast } from './dialogs';

const MOODS = ['😞', '🙁', '😐', '🙂', '😄'];
const err = (e: unknown) => toast(e instanceof Error ? e.message : String(e));

export const diaryPlaceholder = (d: DiaryInfo) => autoTitle(d) || '제목 (선택)';

export function DiaryBar({ note, readOnly }: { note: DiaryNote; readOnly: boolean }) {
  const t = useTheme();
  const d = note.diary;
  const set = (p: Partial<DiaryInfo>) => updateDiary(note.guid, p);
  const [busy, setBusy] = useState(false);

  // 좌표가 있는데 장소 이름·날씨가 없으면 서버에 묻는다
  useEffect(() => {
    if (readOnly || !hasCoords(d) || (d.placeName && d.weather !== undefined)) return;
    void fillMissing(note);
  }, [readOnly, d.lat, d.lng, d.occurredAt, !!d.placeName, d.weather === undefined]); // eslint-disable-line react-hooks/exhaustive-deps

  // 새로 넣은 사진의 촬영 정보 → 제안
  const [suggest, setSuggest] = useState<{ occurredAt?: number; lat?: number; lng?: number; hashes: string[]; metas: Record<string, PhotoMeta> } | null>(null);
  const imgKey = JSON.stringify((note.resources ?? []).filter((r) => r.mime.startsWith('image/')).map((r) => r.hash));
  useEffect(() => {
    if (readOnly) return;
    const { hashes, metas } = newPhotoMetas(note);
    if (!hashes.length) return;
    const s = suggestFromPhotos(d, Object.values(metas));
    if (s) setSuggest({ ...s, hashes, metas });
    else set({ photos: { ...(d.photos ?? {}), ...metas }, seen: [...new Set([...(d.seen ?? []), ...hashes])] });
  }, [imgKey, readOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  const applySuggest = (apply: boolean) => {
    if (!suggest) return;
    const p: Partial<DiaryInfo> = { photos: { ...(d.photos ?? {}), ...suggest.metas }, seen: [...new Set([...(d.seen ?? []), ...suggest.hashes])] };
    if (apply) {
      if (suggest.occurredAt) p.occurredAt = suggest.occurredAt;
      if (suggest.lat != null) { p.lat = suggest.lat; p.lng = suggest.lng; p.placeName = undefined; }
      if (d.weather?.source === 'open-meteo') p.weather = undefined; // 날짜·곳이 바뀌면 날씨를 다시 찾는다
    }
    setSuggest(null);
    set(p);
  };

  const editTime = async () => {
    const v = await prompt({ title: '날짜·시각', message: '예: 2026-12-21 15:30', value: toLocalInput(d.occurredAt).replace('T', ' '), ok: '저장' });
    if (v == null) return;
    const ms = fromLocalInput(v.trim().replace(/\s+/, 'T'));
    if (ms == null) return toast('날짜를 2026-12-21 15:30 처럼 적어 주세요.');
    set({ occurredAt: ms, ...(d.weather?.source === 'open-meteo' && Math.abs(ms - d.occurredAt) > 3600_000 ? { weather: undefined } : {}) });
  };

  const searchPlace = async () => {
    const q = await prompt({ title: '장소 찾기', message: '지명·주소로 찾습니다', value: d.placeName ?? '', ok: '찾기' });
    if (!q?.trim()) return;
    setBusy(true);
    try {
      const list = await diaryApi.geocode(q.trim());
      if (!list.length) return toast('찾은 곳이 없습니다. 이름만 저장할 수도 있어요.');
      await sheet(list.slice(0, 8).map((r) => ({
        label: r.name || r.full,
        onPress: () => set({ placeName: r.name || q.trim(), lat: r.lat, lng: r.lng, ...(d.weather?.source === 'open-meteo' ? { weather: undefined } : {}) }),
      })), '어느 곳인가요?');
    } catch (e) {
      err(e);
    } finally {
      setBusy(false);
    }
  };
  const placeMenu = () => sheet([
    ...(online() ? [{ label: '장소 찾기…', onPress: () => void searchPlace() }] : []),
    { label: '이름만 적기…', onPress: () => void prompt({ title: '장소 이름', value: d.placeName ?? '', ok: '저장' }).then((v) => { if (v != null) set({ placeName: v.trim() || undefined }); }) },
    ...(hasCoords(d) ? [{ label: '좌표 지우기', danger: true, onPress: () => set({ lat: undefined, lng: undefined }) }] : []),
  ], hasCoords(d) ? `장소 · ${d.lat.toFixed(4)}, ${d.lng.toFixed(4)}` : '장소');

  const weatherMenu = () => sheet([
    ...(hasCoords(d) && online() ? [{
      label: '다시 찾기', onPress: () => {
        setBusy(true);
        void fillMissing({ ...note, diary: { ...d, weather: undefined } }, true).catch(err).finally(() => setBusy(false));
      },
    }] : []),
    {
      label: '직접 적기…', onPress: () => void prompt({ title: '날씨', message: '예: 맑음 3°C', value: d.weather?.text ?? (d.weather ? weatherLine(d.weather) : ''), ok: '저장' }).then((v) => {
        if (v == null) return;
        const text = v.trim();
        set({ weather: text ? { code: d.weather?.code ?? 3, tempC: d.weather?.tempC ?? null, ...d.weather, text, source: d.weather?.source ?? 'manual' } : null });
      }),
    },
    ...(d.weather ? [{ label: '날씨 지우기', danger: true, onPress: () => set({ weather: null }) }] : []),
  ], '날씨');

  const people = Array.isArray(d.people) ? d.people : [];
  const editPeople = async () => {
    const v = await prompt({ title: '함께한 사람', message: '쉼표로 나눠 적습니다', value: people.join(', '), ok: '저장' });
    if (v != null) set({ people: cleanPeople(v.split(/[,，、]/)) });
  };
  const moodMenu = () => sheet([
    ...MOODS.map((m, i) => ({ label: `${m}  ${['아주 나쁨', '나쁨', '보통', '좋음', '아주 좋음'][i]}`, onPress: () => set({ mood: i + 1 }) })),
    ...(d.mood ? [{ label: '기분 지우기', danger: true, onPress: () => set({ mood: null }) }] : []),
  ], '기분');

  const chip = (key: string, icon: React.ReactNode, label: string, onPress: () => void, muted = false) => (
    <Pressable key={key} onPress={readOnly ? undefined : onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [st.chip, { borderColor: t.line, backgroundColor: pressed ? t.surface : 'transparent' }]}>
      {icon}
      <Text style={{ color: muted ? t.ink3 : t.ink2, fontSize: 13 }} numberOfLines={1}>{label}</Text>
    </Pressable>
  );

  return (
    <View accessibilityLabel="일기 정보" style={{ paddingHorizontal: 17, paddingBottom: 6, gap: 8 }}>
      <View style={st.wrap}>
        {chip('t', <CalendarClock size={14} color={t.ink2} />, formatDiaryDate(d.occurredAt), editTime)}
        {chip('p', <MapPin size={14} color={t.ink2} />, d.placeName || (hasCoords(d) ? `${d.lat.toFixed(3)}, ${d.lng.toFixed(3)}` : '장소'), placeMenu, !d.placeName && !hasCoords(d))}
        {d.weather || hasCoords(d) ? chip('w', d.weather && !busy ? null : <CloudSun size={14} color={t.ink3} />, busy ? '찾는 중…' : d.weather ? weatherLine(d.weather) : '날씨', weatherMenu, !d.weather) : null}
        {chip('u', <Users size={14} color={t.ink2} />, people.length ? people.join(', ') : '함께한 사람', editPeople, !people.length)}
        {chip('m', d.mood ? <Text style={{ fontSize: 14 }}>{MOODS[d.mood - 1]}</Text> : <Smile size={14} color={t.ink3} />, d.mood ? ['아주 나쁨', '나쁨', '보통', '좋음', '아주 좋음'][d.mood - 1] : '기분', moodMenu, !d.mood)}
      </View>
      {suggest ? (
        <View style={[st.suggest, { backgroundColor: t.surface }]}>
          <Camera size={15} color={t.accent} />
          <Text style={{ flex: 1, color: t.ink, fontSize: 13 }}>
            사진에서 찾음: {[suggest.occurredAt ? formatDiaryDate(suggest.occurredAt) : '', suggest.lat != null ? '촬영 위치' : ''].filter(Boolean).join(' · ')}
          </Text>
          <Pressable onPress={() => applySuggest(true)} accessibilityRole="button" accessibilityLabel="사진 정보 적용" hitSlop={6}><Text style={{ color: t.accent, fontWeight: '600' }}>적용</Text></Pressable>
          <Pressable onPress={() => applySuggest(false)} accessibilityRole="button" accessibilityLabel="사진 정보 무시" hitSlop={6}><Text style={{ color: t.ink3 }}>무시</Text></Pressable>
        </View>
      ) : null}
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 30, borderRadius: 15, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 10, maxWidth: '100%' },
  suggest: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10, paddingHorizontal: 11, paddingVertical: 9 },
});
