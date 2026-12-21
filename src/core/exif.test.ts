import { describe, expect, it } from 'vitest';
import { metaFromPickerExif, readPhotoMeta } from './exif';

/** 시험용 EXIF TIFF 만들기 (빅 엔디언). ifd0 → Exif IFD(원본 시각·시간대) + GPS IFD */
function buildTiff(o: { dt?: string; offset?: string; lat?: [number, number, number, string]; lng?: [number, number, number, string]; gpsDate?: string; gpsTime?: [number, number, number] }): Uint8Array {
  const out: number[] = [];
  const u16 = (v: number) => out.push((v >> 8) & 255, v & 255);
  const u32 = (v: number) => out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
  type E = { tag: number; type: number; count: number; data: number[] };
  const asc = (s: string) => [...s].map((c) => c.charCodeAt(0)).concat(0);
  const rat = (vals: number[]) => vals.flatMap((v) => { const b: number[] = []; const n = Math.round(v * 1000); b.push((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255, 0, 0, 0x03, 0xe8); return b; });
  const exifE: E[] = [];
  if (o.dt) exifE.push({ tag: 0x9003, type: 2, count: o.dt.length + 1, data: asc(o.dt) });
  if (o.offset) exifE.push({ tag: 0x9011, type: 2, count: o.offset.length + 1, data: asc(o.offset) });
  const gpsE: E[] = [];
  if (o.lat) gpsE.push({ tag: 1, type: 2, count: 2, data: asc(o.lat[3]) }, { tag: 2, type: 5, count: 3, data: rat(o.lat.slice(0, 3) as number[]) });
  if (o.lng) gpsE.push({ tag: 3, type: 2, count: 2, data: asc(o.lng[3]) }, { tag: 4, type: 5, count: 3, data: rat(o.lng.slice(0, 3) as number[]) });
  if (o.gpsTime) gpsE.push({ tag: 7, type: 5, count: 3, data: rat(o.gpsTime) });
  if (o.gpsDate) gpsE.push({ tag: 0x1d, type: 2, count: o.gpsDate.length + 1, data: asc(o.gpsDate) });
  // 배치: 머리(8) | IFD0 | ExifIFD | GPSIFD | 값들
  const ifdSize = (n: number) => 2 + n * 12 + 4;
  const ifd0At = 8;
  const exifAt = ifd0At + ifdSize(2);
  const gpsAt = exifAt + ifdSize(exifE.length);
  let dataAt = gpsAt + ifdSize(gpsE.length);
  const blobs: number[][] = [];
  const writeIfd = (es: E[]) => {
    u16(es.length);
    for (const e of es) {
      u16(e.tag); u16(e.type); u32(e.count);
      if (e.data.length <= 4) { const d = [...e.data, 0, 0, 0, 0].slice(0, 4); out.push(...d); }
      else { u32(dataAt); blobs.push(e.data); dataAt += e.data.length; }
    }
    u32(0);
  };
  out.push(0x4d, 0x4d, 0, 0x2a); u32(8);
  writeIfd([{ tag: 0x8769, type: 4, count: 1, data: [0, 0, (exifAt >> 8) & 255, exifAt & 255] }, { tag: 0x8825, type: 4, count: 1, data: [0, 0, (gpsAt >> 8) & 255, gpsAt & 255] }]);
  writeIfd(exifE);
  writeIfd(gpsE);
  for (const b of blobs) out.push(...b);
  return new Uint8Array(out);
}

function jpeg(tiff: Uint8Array): Uint8Array {
  const app1 = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const len = app1.length + 2;
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xe1, len >> 8, len & 255, ...app1, 0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9]);
}

describe('readPhotoMeta', () => {
  it('JPEG: 시간대가 있는 원본 시각과 남·서반구 좌표', () => {
    const m = readPhotoMeta(jpeg(buildTiff({ dt: '2026:12:21 14:03:00', offset: '+09:00', lat: [36, 2, 24, 'N'], lng: [129, 22, 12, 'E'] })));
    expect(m.t).toBe(Date.UTC(2026, 11, 21, 5, 3));
    expect(m.lat).toBeCloseTo(36.04, 5);
    expect(m.lng).toBeCloseTo(129.37, 5);
    const s = readPhotoMeta(jpeg(buildTiff({ lat: [33, 52, 4.8, 'S'], lng: [151, 12, 36, 'W'] })));
    expect(s.lat).toBeCloseTo(-33.868, 3);
    expect(s.lng).toBeCloseTo(-151.21, 3);
    expect(s.t).toBeUndefined();
  });

  it('시간대가 없으면 GPS 시각(UTC)을 쓴다', () => {
    const m = readPhotoMeta(jpeg(buildTiff({ dt: '2024:08:01 18:30:10', gpsDate: '2024:08:01', gpsTime: [9, 30, 10] })));
    expect(m.t).toBe(Date.UTC(2024, 7, 1, 9, 30, 10));
  });

  it('GPS도 없으면 이 기기 시간대로 본다', () => {
    const m = readPhotoMeta(jpeg(buildTiff({ dt: '2024:08:01 18:30:10' })));
    expect(m.t).toBe(new Date(2024, 7, 1, 18, 30, 10).getTime());
  });

  it('HEIC처럼 파일 중간의 Exif 머리도 찾는다', () => {
    const t = buildTiff({ dt: '2025:05:05 10:00:00', offset: '+00:00', lat: [37, 30, 0, 'N'], lng: [127, 0, 0, 'E'] });
    const heic = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, ...new Array(300).fill(7), 0, 0, 0, 6, 0x45, 0x78, 0x69, 0x66, 0, 0, ...t, 1, 2, 3]);
    const m = readPhotoMeta(heic);
    expect(m).toEqual({ t: Date.UTC(2025, 4, 5, 10), lat: 37.5, lng: 127 });
  });

  it('EXIF 없는 파일·깨진 파일·0,0 좌표는 빈 결과', () => {
    expect(readPhotoMeta(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toEqual({});
    expect(readPhotoMeta(new Uint8Array([1, 2, 3]))).toEqual({});
    const broken = jpeg(buildTiff({ dt: '2025:05:05 10:00:00' })).slice(0, 40);
    expect(() => readPhotoMeta(broken)).not.toThrow();
    expect(readPhotoMeta(jpeg(buildTiff({ lat: [0, 0, 0, 'N'], lng: [0, 0, 0, 'E'] })))).toEqual({});
  });
});

describe('휴대폰 사진 고르기 exif', () => {
  it('iOS 묶음 형식 (남반구·서경, 시간대 있음)', () => {
    const m = metaFromPickerExif({ '{Exif}': { DateTimeOriginal: '2026:07:01 11:00:00', OffsetTimeOriginal: '+09:00' }, '{GPS}': { Latitude: 33.5, LatitudeRef: 'S', Longitude: 126.5, LongitudeRef: 'W' } });
    expect(m).toEqual({ t: Date.UTC(2026, 6, 1, 2), lat: -33.5, lng: -126.5 });
  });
  it('안드로이드 평평한 형식 (도분초 유리수 글)', () => {
    const m = metaFromPickerExif({ DateTimeOriginal: '2026:07:01 11:00:00', GPSLatitude: '36/1,3/1,2268/100', GPSLatitudeRef: 'N', GPSLongitude: 129.3784, GPSLongitudeRef: 'E' });
    expect(m.lat).toBeCloseTo(36.0563, 4);
    expect(m.lng).toBeCloseTo(129.3784, 4);
    expect(m.t).toBe(new Date(2026, 6, 1, 11, 0, 0).getTime());
  });
  it('없거나 이상한 값은 버린다', () => {
    expect(metaFromPickerExif(null)).toEqual({});
    expect(metaFromPickerExif({ GPSLatitude: 0, GPSLongitude: 0, DateTimeOriginal: 'x' })).toEqual({});
    expect(metaFromPickerExif({ GPSLatitude: 'abc', GPSLongitude: 500 })).toEqual({});
  });
});
