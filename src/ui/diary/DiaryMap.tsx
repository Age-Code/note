/**
 * 일기 지도 (Leaflet + OpenStreetMap 타일, 키 필요 없음). 일기마다 대표 사진 핀, 누르면 그 일기.
 * 이 파일은 지도 탭을 열 때만 받는다.
 */
import { useEffect, useRef } from 'react';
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
    g.clearLayers();
    markers.current.clear();
    const pts: L.LatLngExpression[] = [];
    let alive = true;
    for (const n of list) {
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
      if (cover) void thumb(cover, 160).then((u) => {
        if (!alive || !u) return;
        const el = mk.getElement()?.querySelector('.sn-diary-pin-dot') as HTMLElement | null;
        if (el) el.style.backgroundImage = `url("${u}")`;
        const pi = pop.querySelector('.sn-diary-pop-img') as HTMLElement | null;
        if (pi) pi.style.backgroundImage = `url("${u}")`;
      });
    }
    if (pts.length === 1) m.setView(pts[0], 13);
    else if (pts.length > 1) m.fitBounds(L.latLngBounds(pts), { padding: [48, 48], maxZoom: 14 });
    return () => { alive = false; };
  }, [list, title, thumb]);

  useEffect(() => {
    const mk = selected ? markers.current.get(selected) : null;
    if (mk && map.current) { mk.openPopup(); map.current.panTo(mk.getLatLng()); }
  }, [selected, list]);

  const missing = list.filter((n) => !hasCoords(n.diary)).length;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={box} className="min-h-[320px] flex-1 overflow-hidden rounded-lg" aria-label="일기 지도" />
      {missing > 0 && <p className="pointer-events-none absolute bottom-2 left-2 z-[500] rounded-full bg-panel/90 px-2.5 py-1 text-[11.5px] text-ink-2 shadow-pop">장소 좌표가 없는 일기 {missing}개는 지도에 없습니다</p>}
    </div>
  );
}
