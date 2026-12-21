/**
 * 일기 지도 (Leaflet + OpenStreetMap 타일, 키 필요 없음). 일기마다 대표 사진 핀, 누르면 그 일기.
 * 이 파일은 지도 탭을 열 때만 받는다.
 */
import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { formatDiaryDate, hasCoords, imageHashes, type DiaryNote } from '../../core/diary';
import { photoTrack } from '../../db/diary';
import { thumbUrl } from './thumbs';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export default function DiaryMap({ list, selected, onOpen, title, thumb = thumbUrl }: { list: DiaryNote[]; selected: string | null; onOpen(guid: string): void; title(n: DiaryNote): string; /** 대표 사진 주소 (링크 방문자는 서버 주소) */ thumb?: (hash: string, size: number) => Promise<string | null> }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const markers = useRef(new Map<string, L.Marker>());
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  const listRef = useRef(list);
  listRef.current = list;
  const titleRef = useRef(title);
  titleRef.current = title;
  const thumbRef = useRef(thumb);
  thumbRef.current = thumb;
  // 지도에 보이는 것(좌표·제목·날짜·대표 사진·동선)이 바뀔 때만 다시 그린다.
  // 본문만 고친 자동 저장마다 핀을 다 지우고 다시 그리면 열린 풍선이 닫히고 지도가 움직인다.
  const pins = useMemo(
    () =>
      JSON.stringify(
        list.map((n) => [
          n.guid,
          hasCoords(n.diary) ? [n.diary.lat, n.diary.lng] : null,
          title(n),
          n.diary.occurredAt,
          imageHashes(n.content)[0] ?? '',
          photoTrack(n).map((p) => [p.lat, p.lng]),
        ]),
      ),
    [list, title],
  );
  // 화면 맞춤은 좌표 묶음이 바뀔 때만 (제목만 바뀌면 보던 자리 그대로)
  const coords = useMemo(() => JSON.stringify(list.filter((n) => hasCoords(n.diary)).map((n) => [n.guid, n.diary.lat, n.diary.lng])), [list]);
  const fitted = useRef<string | null>(null);

  useEffect(() => {
    const m = L.map(box.current!, { zoomControl: true, worldCopyJump: true }).setView([36.3, 127.8], 7);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
    }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(box.current!);
    return () => { ro.disconnect(); m.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    const m = map.current;
    const g = layer.current;
    if (!m || !g) return;
    const openGuid = [...markers.current].find(([, mk]) => mk.isPopupOpen())?.[0];
    g.clearLayers();
    markers.current.clear();
    const pts: L.LatLngExpression[] = [];
    let alive = true;
    const title = titleRef.current;
    for (const n of listRef.current) {
      // 사진마다 좌표가 있으면 그날 동선을 옅은 선으로
      const track = photoTrack(n);
      if (track.length > 1) L.polyline(track.map((p): L.LatLngTuple => [p.lat, p.lng]), { color: '#2FA4B8', weight: 3, opacity: 0.55 }).addTo(g);
      if (!hasCoords(n.diary)) continue;
      const at: L.LatLngExpression = [n.diary.lat, n.diary.lng];
      pts.push(at);
      const cover = imageHashes(n.content)[0];
      const icon = L.divIcon({ className: 'sn-diary-pin', html: '<span class="sn-diary-pin-dot"></span>', iconSize: [40, 40], iconAnchor: [20, 20], popupAnchor: [0, -18] });
      const mk = L.marker(at, { icon, title: title(n) }).addTo(g);
      const pop = document.createElement('div');
      pop.className = 'sn-diary-pop';
      pop.innerHTML = `<div class="sn-diary-pop-img"></div><div class="sn-diary-pop-t">${esc(title(n))}</div><div class="sn-diary-pop-d">${esc(formatDiaryDate(n.diary.occurredAt, false))}</div>`;
      const btn = document.createElement('button');
      btn.textContent = '열기';
      btn.onclick = () => openRef.current(n.guid);
      pop.appendChild(btn);
      mk.bindPopup(pop, { minWidth: 180 });
      mk.on('click', () => openRef.current(n.guid));
      markers.current.set(n.guid, mk);
      if (cover) void thumbRef.current(cover, 160).then((u) => {
        if (!alive || !u) return;
        const el = mk.getElement()?.querySelector('.sn-diary-pin-dot') as HTMLElement | null;
        if (el) el.style.backgroundImage = `url("${u}")`;
        const pi = pop.querySelector('.sn-diary-pop-img') as HTMLElement | null;
        if (pi) pi.style.backgroundImage = `url("${u}")`;
      });
    }
    if (fitted.current !== coords) {
      fitted.current = coords;
      if (pts.length === 1) m.setView(pts[0], 13);
      else if (pts.length > 1) m.fitBounds(L.latLngBounds(pts), { padding: [48, 48], maxZoom: 14 });
    }
    // 다시 그리기 전에 열려 있던 풍선은 자리를 옮기지 않고 다시 연다
    const reopen = openGuid ? markers.current.get(openGuid) : undefined;
    const pop = reopen?.getPopup();
    if (reopen && pop) {
      pop.options.autoPan = false;
      reopen.openPopup();
      pop.options.autoPan = true;
    }
    return () => { alive = false; };
  }, [pins]);

  // 고른 일기가 바뀔 때만 그 핀으로 옮긴다 (같은 일기를 고치는 동안엔 움직이지 않는다)
  const panned = useRef<string | null>(null);
  useEffect(() => {
    if (!selected) { panned.current = null; return; }
    if (panned.current === selected) return;
    const mk = markers.current.get(selected);
    if (mk && map.current) { panned.current = selected; mk.openPopup(); map.current.panTo(mk.getLatLng()); }
  }, [selected, pins]);

  const missing = list.filter((n) => !hasCoords(n.diary)).length;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={box} className="min-h-[320px] flex-1 overflow-hidden rounded-lg" aria-label="일기 지도" />
      {missing > 0 && <p className="pointer-events-none absolute bottom-2 left-2 z-[500] rounded-full bg-panel/90 px-2.5 py-1 text-[11.5px] text-ink-2 shadow-pop">장소 좌표가 없는 일기 {missing}개는 지도에 없습니다</p>}
    </div>
  );
}
