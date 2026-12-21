/**
 * 사진의 촬영 시각·GPS 좌표 읽기 (EXIF). JPEG는 APP1 조각에서, HEIC·기타는 'Exif\0\0' 머리를 찾아 읽는다.
 * 라이브러리 없이 필요한 태그만 본다. 못 읽으면 빈 결과(오류를 던지지 않음).
 */
import type { PhotoMeta } from './diary';

const TAG_EXIF_IFD = 0x8769;
const TAG_GPS_IFD = 0x8825;
const TAG_DATETIME = 0x0132;
const TAG_DATETIME_ORIGINAL = 0x9003;
const TAG_OFFSET_ORIGINAL = 0x9011;

export function readPhotoMeta(buf: ArrayBuffer | Uint8Array): PhotoMeta {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  try {
    const tiff = findTiff(bytes);
    return tiff == null ? {} : parseTiff(bytes, tiff);
  } catch {
    return {};
  }
}

/** TIFF 머리('II*\0' 또는 'MM\0*')가 시작하는 자리 */
function findTiff(b: Uint8Array): number | null {
  if (b[0] === 0xff && b[1] === 0xd8) {
    let p = 2;
    while (p + 4 <= b.length && b[p] === 0xff) {
      const marker = b[p + 1];
      if (marker === 0xda || marker === 0xd9) break; // 그림 데이터 시작
      const len = (b[p + 2] << 8) | b[p + 3];
      if (marker === 0xe1 && isExifHeader(b, p + 4)) return p + 10;
      p += 2 + len;
    }
    return null;
  }
  // HEIC·PNG(eXIf)·WebP 등: 앞쪽 몇 MB에서 머리를 찾는다
  const end = Math.min(b.length - 10, 16 * 1024 * 1024);
  for (let i = 0; i < end; i++) {
    if (b[i] === 0x45 && isExifHeader(b, i) && isTiff(b, i + 6)) return i + 6;
  }
  // PNG eXIf 조각은 'Exif' 머리 없이 바로 TIFF
  const png = b[0] === 0x89 && b[1] === 0x50 ? indexOf(b, [0x65, 0x58, 0x49, 0x66]) : -1;
  if (png > 0 && isTiff(b, png + 4)) return png + 4;
  return null;
}

const isExifHeader = (b: Uint8Array, p: number) => b[p] === 0x45 && b[p + 1] === 0x78 && b[p + 2] === 0x69 && b[p + 3] === 0x66 && b[p + 4] === 0 && b[p + 5] === 0;
const isTiff = (b: Uint8Array, p: number) => (b[p] === 0x49 && b[p + 1] === 0x49 && b[p + 2] === 0x2a && b[p + 3] === 0) || (b[p] === 0x4d && b[p + 1] === 0x4d && b[p + 2] === 0 && b[p + 3] === 0x2a);

function indexOf(b: Uint8Array, pat: number[]): number {
  outer: for (let i = 0; i + pat.length <= b.length; i++) {
    for (let j = 0; j < pat.length; j++) if (b[i + j] !== pat[j]) continue outer;
    return i;
  }
  return -1;
}

interface Entry {
  type: number;
  count: number;
  /** 값이 있는 자리 (4바이트 이하면 항목 안) */
  at: number;
}

function parseTiff(b: Uint8Array, base: number): PhotoMeta {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const le = b[base] === 0x49;
  const u16 = (p: number) => dv.getUint16(p, le);
  const u32 = (p: number) => dv.getUint32(p, le);
  const SIZES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

  function ifd(off: number): Map<number, Entry> {
    const out = new Map<number, Entry>();
    const p = base + off;
    if (off <= 0 || p + 2 > b.length) return out;
    const n = Math.min(u16(p), 512);
    for (let i = 0; i < n; i++) {
      const e = p + 2 + i * 12;
      if (e + 12 > b.length) break;
      const type = u16(e + 2);
      const count = u32(e + 4);
      const size = (SIZES[type] ?? 1) * count;
      const at = size <= 4 ? e + 8 : base + u32(e + 8);
      if (at + size > b.length) continue;
      out.set(u16(e), { type, count, at });
    }
    return out;
  }
  const ascii = (e?: Entry) => {
    if (!e || e.type !== 2) return '';
    let s = '';
    for (let i = 0; i < e.count; i++) {
      const c = b[e.at + i];
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s.trim();
  };
  const num = (e: Entry | undefined, i = 0) => {
    if (!e) return NaN;
    if (e.type === 3) return u16(e.at + i * 2);
    if (e.type === 4) return u32(e.at + i * 4);
    if (e.type === 5 || e.type === 10) {
      const n = e.type === 5 ? u32(e.at + i * 8) : dv.getInt32(e.at + i * 8, le);
      const d = e.type === 5 ? u32(e.at + i * 8 + 4) : dv.getInt32(e.at + i * 8 + 4, le);
      return d ? n / d : NaN;
    }
    return NaN;
  };

  const ifd0 = ifd(u32(base + 4));
  const exif = ifd0.has(TAG_EXIF_IFD) ? ifd(num(ifd0.get(TAG_EXIF_IFD))) : new Map<number, Entry>();
  const gps = ifd0.has(TAG_GPS_IFD) ? ifd(num(ifd0.get(TAG_GPS_IFD))) : new Map<number, Entry>();
  const out: PhotoMeta = {};

  // 좌표
  const dms = (e?: Entry) => (e && e.count >= 3 ? num(e, 0) + num(e, 1) / 60 + num(e, 2) / 3600 : NaN);
  let lat = dms(gps.get(2));
  let lng = dms(gps.get(4));
  if (ascii(gps.get(1)).toUpperCase() === 'S') lat = -lat;
  if (ascii(gps.get(3)).toUpperCase() === 'W') lng = -lng;
  // (0,0)은 위치를 못 잡은 사진이 흔히 남기는 값
  if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)) {
    out.lat = Math.round(lat * 1e6) / 1e6;
    out.lng = Math.round(lng * 1e6) / 1e6;
  }

  // 촬영 시각: 원본 시각 + 시간대(있으면) > GPS(UTC) > 기기 시간대로 본 원본 시각
  const local = ascii(exif.get(TAG_DATETIME_ORIGINAL)) || ascii(ifd0.get(TAG_DATETIME));
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(local);
  const offset = /^([+-])(\d{2}):?(\d{2})$/.exec(ascii(exif.get(TAG_OFFSET_ORIGINAL)));
  if (m && +m[1] > 1900) {
    const parts = [+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]] as const;
    if (offset) {
      const off = (offset[1] === '-' ? -1 : 1) * (+offset[2] * 60 + +offset[3]);
      out.t = Date.UTC(...parts) - off * 60_000;
    } else {
      const gd = /^(\d{4}):(\d{2}):(\d{2})$/.exec(ascii(gps.get(0x1d)));
      const gt = gps.get(7);
      const utc = gd && gt && gt.count >= 3 ? Date.UTC(+gd[1], +gd[2] - 1, +gd[3], num(gt, 0), num(gt, 1), Math.floor(num(gt, 2))) : NaN;
      const asLocal = new Date(...parts).getTime();
      // GPS 시각이 원본 시각과 하루 안쪽이면 (시간대 차이) 그것이 정확하다
      out.t = Number.isFinite(utc) && Math.abs(utc - asLocal) < 26 * 3600_000 ? utc : asLocal;
    }
  }
  return out;
}

// ── 휴대폰 사진 고르기 결과(expo-image-picker exif) ──────────────────────────

const pickNum = (v: unknown): number | undefined => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim()) {
    // '36/1,3/1,2268/100' (도·분·초 유리수) 또는 '36.0563'
    if (v.includes('/') || v.includes(',')) {
      const parts = v.split(',').map((p) => { const [a, b] = p.split('/').map(Number); return b ? a / b : a; });
      if (parts.every((x) => Number.isFinite(x))) return parts[0] + (parts[1] ?? 0) / 60 + (parts[2] ?? 0) / 3600;
      return undefined;
    }
    const x = Number(v);
    return Number.isFinite(x) ? x : undefined;
  }
  if (Array.isArray(v) && v.length && v.every((x) => typeof x === 'number')) return v[0] + (v[1] ?? 0) / 60 + (v[2] ?? 0) / 3600;
  return undefined;
};

/** 'YYYY:MM:DD HH:MM:SS' (+ '+09:00') → ms. 시간대가 없으면 휴대폰 시각대로 */
function exifTime(s: unknown, offset?: unknown): number | undefined {
  if (typeof s !== 'string') return undefined;
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s.trim());
  if (!m) return undefined;
  const [y, mo, d, h, mi, se] = m.slice(1).map(Number);
  if (typeof offset === 'string' && /^[+-]\d{2}:\d{2}$/.test(offset)) {
    const sign = offset[0] === '-' ? -1 : 1;
    const off = sign * (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4, 6)));
    return Date.UTC(y, mo - 1, d, h, mi, se) - off * 60_000;
  }
  const t = new Date(y, mo - 1, d, h, mi, se).getTime();
  return Number.isFinite(t) ? t : undefined;
}

/**
 * 사진 고르기 결과의 exif 객체(iOS는 {Exif}·{GPS} 묶음, 안드로이드는 평평한 칸) → 촬영 정보.
 * 형식이 다르거나 없으면 빈 객체.
 */
export function metaFromPickerExif(exif: Record<string, unknown> | null | undefined): PhotoMeta {
  if (!exif || typeof exif !== 'object') return {};
  const ex = (exif['{Exif}'] as Record<string, unknown> | undefined) ?? exif;
  const gps = (exif['{GPS}'] as Record<string, unknown> | undefined) ?? exif;
  const out: PhotoMeta = {};
  const t = exifTime(ex.DateTimeOriginal ?? ex.DateTimeDigitized ?? exif.DateTime, ex.OffsetTimeOriginal ?? ex.OffsetTime);
  if (t) out.t = t;
  let lat = pickNum(gps.Latitude ?? gps.GPSLatitude);
  let lng = pickNum(gps.Longitude ?? gps.GPSLongitude);
  const latRef = gps.LatitudeRef ?? gps.GPSLatitudeRef;
  const lngRef = gps.LongitudeRef ?? gps.GPSLongitudeRef;
  if (lat != null && latRef === 'S' && lat > 0) lat = -lat;
  if (lng != null && lngRef === 'W' && lng > 0) lng = -lng;
  if (lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)) {
    out.lat = lat;
    out.lng = lng;
  }
  return out;
}

