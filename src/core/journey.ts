/**
 * Journey(일기 앱) 내보내기 ZIP 읽기. ZIP 안에는 항목마다 '<id>.json' 하나와 사진 파일들이 있다.
 * 항목 JSON 예: { id, date_journal(ms), date_modified, timezone, text, type: 'html'|'markdown', address,
 *   lat, lon (없으면 아주 큰 수), weather: { id, degree_c, description, place }, photos: ['a.jpg'], tags: [], mood }
 */
import { enmlToDoc, type PMNode } from './enex';
import { markdownToDoc } from './mdToDoc';
import { cleanPeople, owmToWmo, type DiaryInfo } from './diary';

export interface JourneyEntry {
  key: string;
  diary: DiaryInfo;
  title: string;
  /** 본문 (사진은 빠져 있음) */
  doc: PMNode;
  photos: string[];
  tags: string[];
  created: number;
  updated: number;
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(+v) ? +v : undefined);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export function isJourneyEntry(o: unknown): o is Record<string, unknown> {
  return !!o && typeof o === 'object' && 'date_journal' in o && ('text' in o || 'photos' in o);
}

export function parseJourneyEntry(o: Record<string, unknown>, fileName = ''): JourneyEntry | null {
  const t = num(o.date_journal);
  if (t == null || t <= 0) return null;
  const id = str(o.id) || fileName.replace(/\.json$/i, '') || String(t);
  const diary: DiaryInfo = { occurredAt: t, importKey: `journey:${id}` };
  const lat = num(o.lat);
  const lng = num(o.lon ?? o.lng);
  // Journey는 위치가 없으면 lat/lon에 아주 큰 수(Double.MAX_VALUE)를 넣는다
  if (lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)) {
    diary.lat = lat;
    diary.lng = lng;
  }
  const w = o.weather as Record<string, unknown> | undefined;
  const place = str(o.address) || str(w?.place);
  if (place) diary.placeName = place;
  const deg = num(w?.degree_c);
  const wid = num(w?.id);
  // 날씨가 없으면 Journey는 degree_c에 아주 큰 수, id에 -1 등을 둔다
  if (w && deg != null && Math.abs(deg) < 80 && wid != null && wid > 0) {
    diary.weather = { code: owmToWmo(wid), tempC: Math.round(deg * 10) / 10, text: undefined, source: 'journey' };
  }
  const mood = num(o.mood);
  if (mood != null && mood > 0) diary.mood = Math.min(5, Math.max(1, Math.round(mood)));
  const text = typeof o.text === 'string' ? o.text : '';
  const isHtml = str(o.type).toLowerCase() === 'html' || /<\/?(p|div|br|span|b|i|ul|ol|li|h\d)\b/i.test(text);
  let doc: PMNode;
  if (!text.trim()) doc = { type: 'doc', content: [] };
  else if (isHtml) doc = enmlToDoc(text);
  else doc = markdownToDoc(text); // Journey 기본 글은 Markdown
  // 제목: 본문 첫 줄이 '# 제목'·<h1>이면 그것, 아니면 비워 둔다 (목록은 날짜·장소로 보인다)
  let title = '';
  const first = doc.content?.[0];
  if (first?.type === 'heading') {
    title = (first.content ?? []).map((c) => c.text ?? '').join('').trim().slice(0, 255);
    if (title) doc.content = doc.content!.slice(1);
  }
  const photos = Array.isArray(o.photos) ? o.photos.filter((p): p is string => typeof p === 'string' && !!p.trim()) : [];
  const tags = Array.isArray(o.tags) ? o.tags.filter((p): p is string => typeof p === 'string' && !!p.trim()).map((s) => s.trim()) : [];
  // Journey에는 '인물' 칸이 없어 '@이름' 태그를 동행으로 본다
  const people = tags.filter((s) => s.startsWith('@'));
  if (people.length) diary.people = cleanPeople(people);
  return {
    key: diary.importKey!,
    diary,
    title,
    doc,
    photos,
    tags: tags.filter((s) => !s.startsWith('@')),
    created: t,
    updated: num(o.date_modified) ?? t,
  };
}

/** ZIP 안 사진 파일 찾기: 이름 그대로, 없으면 경로를 뺀 이름으로 */
export function photoLookup(names: string[]): (photo: string) => string | undefined {
  const exact = new Set(names);
  const base = new Map<string, string>();
  for (const n of names) base.set(n.split('/').pop()!.toLowerCase(), n);
  return (p) => (exact.has(p) ? p : base.get(p.split('/').pop()!.toLowerCase()));
}
