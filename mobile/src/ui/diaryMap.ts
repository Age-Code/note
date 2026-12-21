/** 일기 → 지도에 보낼 핀·동선 (지도 페이지에는 글자만 보낸다: 제목·날짜·좌표) */
import { formatDiaryDate, hasCoords, type DiaryNote } from '@core/diary';
import { autoTitle } from '@core/diary';

export interface MapPins {
  pins: { guid: string; lat: number; lng: number; title: string; date: string }[];
  tracks: [number, number][][];
}

export function mapPins(list: DiaryNote[]): MapPins {
  const pins: MapPins['pins'] = [];
  const tracks: MapPins['tracks'] = [];
  for (const n of list) {
    const d = n.diary;
    if (hasCoords(d)) pins.push({ guid: n.guid, lat: d.lat, lng: d.lng, title: (n.title || autoTitle(d) || '일기').slice(0, 120), date: formatDiaryDate(d.occurredAt, false) });
    // 사진마다 좌표가 있으면 그날 동선
    const track = Object.values(d.photos ?? {})
      .filter((m): m is { lat: number; lng: number; t?: number } => hasCoords(m))
      .sort((a, b) => (a.t ?? 0) - (b.t ?? 0))
      .map((m): [number, number] => [m.lat, m.lng]);
    if (track.length > 1) tracks.push(track);
  }
  return { pins, tracks };
}
