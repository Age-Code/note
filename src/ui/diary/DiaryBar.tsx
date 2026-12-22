/**
 * 일기 칸 (편집기 제목 아래): 날짜·시각 · 장소 · 날씨 · 함께한 사람 · 기분.
 * 사진을 넣으면 촬영 시각·GPS를 읽어 '적용'할지 묻는다. 좌표가 생기면 장소 이름과 그날 날씨를 저절로 찾는다.
 */
import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarClock, Camera, Crosshair, Loader2, MapPin, RefreshCw, Search, Users, X } from 'lucide-react';
import { db } from '../../db/db';
import { newPhotoMetas, updateDiary } from '../../db/diary';
import { diaryApi } from '../../db/server';
import { formatDiaryDate, fromLocalInput, hasCoords, suggestFromPhotos, toLocalInput, weatherLabel, weatherLine, type DiaryInfo, type DiaryNote, type PhotoMeta } from '../../core/diary';
import { canLookup, fillMissing } from './autofill';
import { useDialogs } from '../dialogs';

const MOODS = ['😞', '🙁', '😐', '🙂', '😄'];
const chip = 'flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-line px-2.5 text-[12.5px] text-ink-2 hover:bg-surface hover:text-ink';

export function DiaryBar({ note, readOnly }: { note: DiaryNote; readOnly: boolean }) {
  const d = note.diary;
  const { toast } = useDialogs();
  const set = (p: Partial<DiaryInfo>) => updateDiary(note.guid, p).catch((e) => toast(String(e?.message ?? e)));
  const [placeOpen, setPlaceOpen] = useState(false);
  const [editTime, setEditTime] = useState(false);
  const [busy, setBusy] = useState(false);
  const [filling, setFilling] = useState(false);

  // 자동 채우기: 좌표가 있는데 장소 이름·날씨가 없으면 (날씨를 일부러 지웠으면(null) 두고 둔다)
  useEffect(() => {
    if (readOnly || !hasCoords(d) || (d.placeName && d.weather !== undefined)) return;
    let alive = true;
    setFilling(true);
    void fillMissing(note).finally(() => { if (alive) setFilling(false); });
    return () => { alive = false; };
  }, [readOnly, d.lat, d.lng, d.occurredAt, !!d.placeName, d.weather === undefined]); // eslint-disable-line react-hooks/exhaustive-deps

  // 사진 촬영 정보 → 제안
  const [suggest, setSuggest] = useState<{ occurredAt?: number; lat?: number; lng?: number; hashes: string[]; metas: Record<string, PhotoMeta> } | null>(null);
  const imgKey = JSON.stringify((note.resources ?? []).filter((r) => r.mime.startsWith('image/')).map((r) => r.hash));
  useEffect(() => {
    if (readOnly) return;
    let alive = true;
    void newPhotoMetas(note).then(async ({ hashes, metas }) => {
      if (!alive || !hashes.length) return;
      const s = suggestFromPhotos(d, Object.values(metas));
      const photos = { ...(d.photos ?? {}), ...metas };
      const seen = [...new Set([...(d.seen ?? []), ...hashes])];
      if (s) setSuggest({ ...s, hashes, metas });
      else await updateDiary(note.guid, { photos, seen }); // 제안할 것이 없으면 본 것으로만 적어 둔다
    });
    return () => { alive = false; };
  }, [imgKey, readOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  const applySuggest = async (apply: boolean) => {
    if (!suggest) return;
    const p: Partial<DiaryInfo> = { photos: { ...(d.photos ?? {}), ...suggest.metas }, seen: [...new Set([...(d.seen ?? []), ...suggest.hashes])] };
    if (apply) {
      if (suggest.occurredAt) p.occurredAt = suggest.occurredAt;
      if (suggest.lat != null) { p.lat = suggest.lat; p.lng = suggest.lng; p.placeName = undefined; }
      if (d.weather?.source === 'open-meteo') p.weather = undefined; // 날짜·곳이 바뀌면 날씨를 다시 찾는다
    }
    setSuggest(null);
    await set(p);
  };

  const setTime = (t: number) => {
    const p: Partial<DiaryInfo> = { occurredAt: t };
    if (d.weather?.source === 'open-meteo' && Math.abs(t - d.occurredAt) > 3600_000) p.weather = undefined;
    void set(p);
  };

  const refreshWeather = async () => {
    if (!hasCoords(d)) return toast('날씨를 찾으려면 먼저 장소를 정하세요.');
    if (!canLookup()) return toast('서버에 연결되면 날씨를 찾을 수 있습니다. 로그인했는지·인터넷 연결을 확인하세요.');
    setBusy(true);
    try {
      const w = await diaryApi.weather(d.lat, d.lng, d.occurredAt);
      await set({ weather: { code: w.code, tempC: w.tempC, at: w.at, source: 'open-meteo' } });
    } catch (e) {
      toast(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  const weather = d.weather ? weatherLabel(d.weather) : null;
  return (
    <div className="mb-3 flex flex-col gap-2" aria-label="일기 정보">
      <div className="flex flex-wrap items-center gap-1.5">
        {editTime && !readOnly ? (
          <input type="datetime-local" autoFocus defaultValue={toLocalInput(d.occurredAt)} aria-label="날짜와 시각"
            onBlur={(e) => { const t = fromLocalInput(e.target.value); if (t != null && e.target.value !== toLocalInput(d.occurredAt)) setTime(t); setEditTime(false); }}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setEditTime(false); }}
            className="h-7 rounded-full border border-accent bg-transparent px-2.5 text-[12.5px] text-ink outline-none" />
        ) : (
          <button className={chip} disabled={readOnly} onClick={() => setEditTime(true)} title="날짜·시각 바꾸기"><CalendarClock size={14} />{formatDiaryDate(d.occurredAt)}</button>
        )}
        <div className="relative">
          <button className={`${chip} max-w-[260px]`} disabled={readOnly} onClick={() => setPlaceOpen((o) => !o)} aria-expanded={placeOpen} title={hasCoords(d) ? `${d.lat.toFixed(5)}, ${d.lng.toFixed(5)}` : '장소 정하기'}>
            <MapPin size={14} className={hasCoords(d) ? 'text-accent' : ''} />
            <span className="truncate">{d.placeName || (hasCoords(d) ? `${d.lat.toFixed(3)}, ${d.lng.toFixed(3)}` : '장소')}</span>
          </button>
          {placeOpen && <PlacePopover d={d} onClose={() => setPlaceOpen(false)} onSet={(p) => {
            const patch: Partial<DiaryInfo> = { ...p };
            if ((p.lat !== undefined || 'lat' in p) && d.weather?.source === 'open-meteo') patch.weather = undefined;
            void set(patch);
          }} />}
        </div>
        <WeatherChip d={d} readOnly={readOnly} busy={busy} filling={filling} onRefresh={refreshWeather} onText={(text) => set({ weather: text ? { code: d.weather?.code ?? 3, tempC: d.weather?.tempC ?? null, ...d.weather, text, source: d.weather?.source ?? 'manual' } : null })} label={weather ? weatherLine(d.weather) : null} />
        <People d={d} readOnly={readOnly} onSet={(people) => set({ people })} />
        <div className="flex items-center" role="group" aria-label="기분">
          {MOODS.map((m, i) => (
            <button key={m} disabled={readOnly} aria-pressed={d.mood === i + 1} title={`기분 ${i + 1}`} onClick={() => set({ mood: d.mood === i + 1 ? null : i + 1 })}
              className={`h-7 w-7 rounded-full text-[15px] ${d.mood === i + 1 ? 'bg-surface ring-1 ring-line' : d.mood ? 'opacity-30 hover:opacity-80' : 'opacity-45 hover:opacity-100'}`}>{m}</button>
          ))}
        </div>
      </div>
      {suggest && !readOnly && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-accent/40 bg-accent/5 px-3 py-2 text-[13px] text-ink" role="status">
          <Camera size={15} className="text-accent" />
          <span className="min-w-0 flex-1">
            사진에서 찾음: {[suggest.occurredAt && formatDiaryDate(suggest.occurredAt), suggest.lat != null && `위치 ${suggest.lat.toFixed(4)}, ${suggest.lng!.toFixed(4)}`].filter(Boolean).join(' · ')}
          </span>
          <button onClick={() => void applySuggest(true)} className="h-7 rounded-full bg-primary px-3 text-[12.5px] font-medium text-on-primary">적용</button>
          <button onClick={() => void applySuggest(false)} className="h-7 rounded-full px-2.5 text-[12.5px] text-ink-2 hover:bg-surface">무시</button>
        </div>
      )}
    </div>
  );
}

function WeatherChip({ d, readOnly, busy, filling, label, onRefresh, onText }: { d: DiaryInfo; readOnly: boolean; busy: boolean; filling: boolean; label: string | null; onRefresh(): void; onText(t: string): void }) {
  const { prompt } = useDialogs();
  if (!label && readOnly) return null;
  return (
    <span className="flex items-center">
      <button className={chip} disabled={readOnly} title={d.weather?.source === 'open-meteo' ? 'Open-Meteo 기록 · 눌러서 설명 고치기' : '날씨 설명 고치기'}
        onClick={async () => { const t = await prompt({ title: '날씨', label: '날씨 설명 (비우면 지움)', initial: d.weather ? weatherLabel(d.weather).text : '' }); if (t != null) onText(t.trim()); }}>
        {label ?? (hasCoords(d) && d.weather === undefined ? (filling || busy ? '날씨 찾는 중…' : canLookup() ? '날씨' : '날씨 (연결되면 찾음)') : '날씨')}
      </button>
      {!readOnly && hasCoords(d) && (
        <button onClick={onRefresh} disabled={busy} aria-label="날씨 다시 찾기" title="그날·그곳 날씨 다시 찾기" className="ml-0.5 flex h-7 w-7 items-center justify-center rounded-full text-ink-3 hover:bg-surface hover:text-ink">
          {busy ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
        </button>
      )}
    </span>
  );
}

function People({ d, readOnly, onSet }: { d: DiaryInfo; readOnly: boolean; onSet(p: string[]): void }) {
  const people = Array.isArray(d.people) ? d.people : [];
  const [text, setText] = useState('');
  const known = useLiveQuery(async () => {
    const s = new Set<string>();
    await db.notes.each((n) => { const ps = n.diary?.people; if (Array.isArray(ps)) for (const p of ps) if (typeof p === 'string') s.add(p); });
    return [...s];
  }, []) ?? [];
  const add = () => {
    const parts = text.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
    if (parts.length) onSet([...people, ...parts]);
    setText('');
  };
  return (
    <span className="flex flex-wrap items-center gap-1">
      <Users size={14} className="ml-1 text-ink-2" aria-hidden />
      {people.map((p) => (
        <span key={p} className="flex h-7 items-center gap-1 rounded-full bg-surface pl-2.5 pr-1 text-[12.5px] text-ink">
          {p}
          {!readOnly && <button aria-label={`${p} 빼기`} onClick={() => onSet(people.filter((x) => x !== p))} className="rounded-full p-0.5 text-ink-2 hover:text-ink"><X size={12} /></button>}
        </span>
      ))}
      {!readOnly && (
        <>
          <input value={text} list="sn-diary-people" onChange={(e) => setText(e.target.value)} onBlur={add} placeholder={people.length ? '+' : '함께한 사람'} aria-label="함께한 사람 넣기"
            onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ',') && !e.nativeEvent.isComposing) { e.preventDefault(); add(); } }}
            className="sn-nolistarrow h-7 w-24 rounded-full bg-transparent px-2 text-[12.5px] text-ink outline-none placeholder:text-ink-3 focus:ring-1 focus:ring-line" />
          <datalist id="sn-diary-people">{known.filter((k) => !people.includes(k)).map((k) => <option key={k} value={k} />)}</datalist>
        </>
      )}
    </span>
  );
}

function PlacePopover({ d, onClose, onSet }: { d: DiaryInfo; onClose(): void; onSet(p: Partial<DiaryInfo>): void }) {
  const [name, setName] = useState(d.placeName ?? '');
  const [results, setResults] = useState<{ name: string; full: string; lat: number; lng: number }[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [onClose]);
  const online = canLookup();
  const search = async () => {
    if (!name.trim()) return;
    setBusy('search'); setErr('');
    try { setResults(await diaryApi.geocode(name.trim())); } catch (e) { setErr(String((e as Error).message)); } finally { setBusy(null); }
  };
  const here = () => {
    if (!navigator.geolocation) return setErr('이 브라우저는 위치를 알려 주지 않습니다.');
    setBusy('here'); setErr('');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Math.round(pos.coords.latitude * 1e6) / 1e6;
        const lng = Math.round(pos.coords.longitude * 1e6) / 1e6;
        let placeName: string | undefined;
        if (online) placeName = await diaryApi.place(lat, lng).then((r) => r.name, () => undefined);
        onSet({ lat, lng, placeName });
        setBusy(null);
        onClose();
      },
      (e) => { setBusy(null); setErr(e.code === 1 ? '위치 권한이 꺼져 있습니다. 사진을 넣으면 사진의 위치를 쓸 수 있습니다.' : '현재 위치를 알지 못했습니다.'); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  };
  return (
    <div ref={ref} className="absolute left-0 top-9 z-30 w-[320px] rounded-xl border border-line bg-panel p-3 shadow-pop max-sm:w-[calc(100vw-48px)]" role="dialog" aria-label="장소">
      <div className="flex items-center gap-1.5">
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="장소 이름 (예: 포항 영일대)" aria-label="장소 이름"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); if (online) void search(); else { onSet({ placeName: name.trim() || undefined }); onClose(); } } }}
          className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-transparent px-2.5 text-[13.5px] text-ink outline-none focus:border-accent" />
        {online && <button onClick={() => void search()} aria-label="장소 찾기" title="지도에서 찾기" className="flex h-9 w-9 items-center justify-center rounded-lg border border-line text-ink-2 hover:text-ink">{busy === 'search' ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}</button>}
      </div>
      {results && (
        <ul className="mt-2 max-h-56 overflow-y-auto">
          {!results.length && <li className="px-1 py-2 text-[12.5px] text-ink-3">찾은 곳이 없습니다. 이름만 저장하려면 아래 단추를 누르세요.</li>}
          {results.map((r, i) => (
            <li key={i}>
              <button onClick={() => { onSet({ placeName: r.name || name.trim(), lat: r.lat, lng: r.lng }); onClose(); }} className="w-full rounded-md px-2 py-1.5 text-left hover:bg-surface">
                <div className="truncate text-[13px] text-ink">{r.name}</div>
                <div className="truncate text-[11.5px] text-ink-3">{r.full}</div>
              </button>
            </li>
          ))}
        </ul>
      )}
      {err && <p className="mt-2 text-[12px] text-danger">{err}</p>}
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button onClick={() => { onSet({ placeName: name.trim() || undefined }); onClose(); }} className="h-8 rounded-full border border-line px-3 text-[12.5px] text-ink hover:bg-surface">이름만 저장</button>
        <button onClick={here} className="flex h-8 items-center gap-1 rounded-full border border-line px-3 text-[12.5px] text-ink hover:bg-surface">{busy === 'here' ? <Loader2 size={13} className="animate-spin" /> : <Crosshair size={13} />} 현재 위치</button>
        {hasCoords(d) && <button onClick={() => { onSet({ lat: undefined, lng: undefined }); onClose(); }} className="h-8 rounded-full px-3 text-[12.5px] text-ink-2 hover:bg-surface">좌표 지우기</button>}
      </div>
      {!online && <p className="mt-2 text-[11.5px] leading-4 text-ink-3">서버에 연결되지 않아 지도 찾기는 쉽니다. 이름은 지금 저장하고, 사진의 위치나 현재 위치는 좌표로 저장됩니다.</p>}
    </div>
  );
}
