/**
 * 첨부(이미지·파일) — 구현 명세 ① Resource를 단순화한 것.
 * 파일 내용은 MD5(16진)로 이름을 붙여 따로 저장하고(브라우저 IndexedDB, 서버 디스크),
 * 노트 본문에는 그 해시만 가진 노드(image / attachment)를 둔다. ENML의 <en-media hash>와 같은 방식이다.
 * 같은 파일을 여러 번 넣어도 한 번만 저장된다.
 */
import SparkMD5 from 'spark-md5';
import { LIMITS } from './limits';

export interface ResourceRef {
  hash: string;
  mime: string;
  size: number;
  fileName: string;
  width?: number;
  height?: number;
}

/** 본문 노드 이름 */
export const IMAGE_NODE = 'image';
export const ATTACHMENT_NODE = 'attachment';

/** 화면에 그림으로 넣는 형식 (그 밖은 파일 카드) */
export const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'image/svg+xml', 'image/avif']);

export const isImageMime = (m: string) => IMAGE_MIMES.has(m.toLowerCase());

/** 첨부 모아 보기의 종류 */
export type FileKind = 'image' | 'pdf' | 'doc' | 'audio' | 'other';
export function fileKind(mime: string): FileKind {
  const m = (mime || '').toLowerCase();
  if (isImageMime(m)) return 'image';
  if (m === 'application/pdf') return 'pdf';
  if (m.startsWith('audio/') || m.startsWith('video/')) return 'audio';
  if (m.startsWith('text/') || /word|excel|spreadsheet|presentation|powerpoint|hwp|opendocument|rtf|csv|json/.test(m)) return 'doc';
  return 'other';
}

/**
 * blob: 주소를 만들 때 쓸 형식. blob: 주소는 이 앱과 같은 출처(origin)라서, HTML·SVG처럼 스크립트가 도는 형식으로 만들면
 * 남이 넣은 첨부를 새 창에서 여는 순간 그 스크립트가 내 로그인 정보를 읽을 수 있다. 노드에 적힌 형식(mime)은 노트를 고친
 * 누구나 바꿀 수 있으므로, 스크립트가 돌 수 없는 형식만 그대로 두고 나머지는 내려받기 전용(octet-stream)으로 만든다.
 * SVG는 그림으로만 보이도록 blob: 대신 data: 주소를 쓴다(fileSource).
 */
const BLOB_SAFE = /^(image\/(png|jpeg|gif|webp|bmp|avif)|application\/pdf|text\/plain|audio\/[a-z0-9.+-]+|video\/[a-z0-9.+-]+)$/;
export function blobSafeMime(m: string | null | undefined): string {
  const base = (m ?? '').split(';')[0].trim().toLowerCase();
  if (base === 'image/svg+xml') return base;
  return BLOB_SAFE.test(base) ? base : 'application/octet-stream';
}

export const HASH_RE = /^[0-9a-f]{32}$/;

export function md5Bytes(data: ArrayBuffer | Uint8Array): string {
  const buf = data instanceof Uint8Array ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data;
  return SparkMD5.ArrayBuffer.hash(buf as ArrayBuffer);
}

/** 브라우저가 형식을 모를 때 확장자로 추정 */
export function guessMime(fileName: string, given = ''): string {
  if (given && given !== 'application/octet-stream') return given.toLowerCase();
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  const map: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif',
    pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json', zip: 'application/zip',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', mp4: 'video/mp4', mov: 'video/quicktime',
    doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    hwp: 'application/x-hwp', hwpx: 'application/haansofthwpx',
  };
  return map[ext] ?? 'application/octet-stream';
}

/** 파일 이름 정리: 경로·제어문자 제거, 255자 */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const t = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (t || '파일').slice(0, 255);
}

export function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function checkFileSize(size: number): string | null {
  if (size > LIMITS.RESOURCE_SIZE_MAX) return `파일 하나는 ${LIMITS.RESOURCE_SIZE_MAX / 1024 / 1024} MB까지 넣을 수 있습니다.`;
  return null;
}

interface PMNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: PMNode[];
}

/** 본문에 들어 있는 첨부 목록 (해시 기준 중복 제거, 나온 순서) */
export function collectResources(doc: unknown): ResourceRef[] {
  const out = new Map<string, ResourceRef>();
  const walk = (n: PMNode) => {
    if ((n.type === IMAGE_NODE || n.type === ATTACHMENT_NODE) && typeof n.attrs?.hash === 'string' && HASH_RE.test(n.attrs.hash)) {
      const a = n.attrs;
      const hash = a.hash as string;
      if (!out.has(hash)) {
        const r: ResourceRef = {
          hash,
          mime: typeof a.mime === 'string' && a.mime ? a.mime : n.type === IMAGE_NODE ? 'image/png' : 'application/octet-stream',
          size: typeof a.size === 'number' ? a.size : 0,
          fileName: typeof a.fileName === 'string' ? a.fileName : '',
        };
        if (typeof a.width === 'number') r.width = a.width;
        if (typeof a.height === 'number') r.height = a.height;
        out.set(hash, r);
      }
    }
    n.content?.forEach(walk);
  };
  if (doc && typeof doc === 'object') walk(doc as PMNode);
  return [...out.values()];
}

/** resource:image/* 같은 형식 비교 */
export function mimeMatches(mime: string, pattern: string): boolean {
  const m = mime.toLowerCase();
  const p = pattern.toLowerCase();
  if (p === '*') return true;
  if (p.endsWith('*')) return m.startsWith(p.slice(0, -1));
  return m === p;
}
