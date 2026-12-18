/**
 * 웹 클리퍼 (명세 ③ 웹 클리퍼, 브라우저 확장 clipper/) — 화면과 무관한 부분.
 * 확장은 페이지를 에디터 JSON으로 바꾼 뒤(enex.ts의 enmlToDoc), 여기서 이미지를 첨부로 바꾸고 노트를 만들어
 * 다른 기기와 같은 동기화 API(PUT /api/sync/{kind}/{guid}, 기대 USN 0 = 새로 만들기)로 저장한다.
 */
import { ApiError, seg, type BinHttp, type Http } from './api';
import { summarize } from './content';
import { IMAGE_NODE, cleanFileName, isImageMime, md5Bytes } from './files';
import { newGuid } from './id';
import { LIMITS } from './limits';
import type { PMNode } from './enex';
import { normalizeNoteTitle, validateTagName } from './validate';
import type { Note, Notebook, Tag } from './types';

export type ClipMode = 'article' | 'page' | 'selection' | 'bookmark' | 'screenshot' | 'email' | 'pdf';

export const MODE_LABEL: Record<ClipMode, string> = {
  article: '본문만',
  page: '전체 페이지',
  selection: '선택 영역',
  bookmark: '북마크',
  screenshot: '화면 캡처',
  email: '메일',
  pdf: 'PDF 파일',
};

/** 이 주소가 PDF 파일로 보이는가 (브라우저 PDF 보기 화면) */
export const isPdfUrl = (url: string) => /^https?:\/\/[^?#]+\.pdf([?#].*)?$/i.test(url);
/** 메일 화면 (지금은 Gmail) */
export const isMailUrl = (url: string) => /^https:\/\/mail\.google\.com\//i.test(url);

/** PDF 저장: 파일 첨부 + 원래 주소 */
export function pdfDoc(o: { url: string; hash: string; size: number; fileName: string }): PMNode {
  return {
    type: 'doc',
    content: [
      { type: 'attachment', attrs: { hash: o.hash, mime: 'application/pdf', size: o.size, fileName: o.fileName } },
      { type: 'paragraph', content: [{ type: 'text', text: o.url, marks: [{ type: 'link', attrs: { href: o.url } }] }] },
    ],
  };
}

/** 주소 끝의 파일 이름 (없으면 '문서.pdf') */
export function pdfFileName(url: string): string {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
    return last && /\.pdf$/i.test(last) ? last.slice(0, 120) : '문서.pdf';
  } catch {
    return '문서.pdf';
  }
}

export const CLIP_SOURCE = 'web.clip';
export const DEFAULT_NOTEBOOK_NAME = '내 노트북';
/** 한 번에 내려받을 이미지 수 (추정: 긴 글도 대개 이 안에 든다) */
export const MAX_CLIP_IMAGES = 40;

export interface ClipTargets {
  notebooks: { guid: string; name: string; stack: string | null; isDefault: boolean }[];
  tags: { guid: string; name: string }[];
}

/** 페이지에서 뽑은 결과 (확장의 content script가 만든다) */
export interface PageClip {
  title: string;
  url: string;
  doc: PMNode;
}

const para = (text?: string): PMNode => (text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' });

/** 'http://' 생략 허용, 끝의 / 제거 */
export function normalizeServerUrl(raw: string): string {
  let u = raw.trim().replace(/\/+$/, '');
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = `http://${u}`;
  return u;
}

/** 본문에서 아직 주소(src)로만 걸린 이미지 — 내려받아 첨부로 바꿀 대상 */
export function imageSources(doc: PMNode): string[] {
  const out = new Set<string>();
  const walk = (n: PMNode) => {
    const src = n.attrs?.src;
    if (n.type === IMAGE_NODE && !n.attrs?.hash && typeof src === 'string' && /^https?:\/\//i.test(src)) out.add(src);
    n.content?.forEach(walk);
  };
  walk(doc);
  return [...out];
}

export interface StoredImage {
  hash: string;
  mime: string;
  size: number;
  fileName: string;
  width?: number | null;
  height?: number | null;
}

/** 내려받은 이미지는 첨부(해시)로, 못 받은 것은 주소 그대로 둔다 */
export function replaceImages(doc: PMNode, stored: Map<string, StoredImage>): PMNode {
  const walk = (n: PMNode): PMNode => {
    const src = n.attrs?.src;
    if (n.type === IMAGE_NODE && typeof src === 'string' && stored.has(src)) {
      const s = stored.get(src)!;
      return { type: IMAGE_NODE, attrs: { hash: s.hash, mime: s.mime, size: s.size, fileName: s.fileName, width: s.width ?? null, height: s.height ?? null } };
    }
    return n.content ? { ...n, content: n.content.map(walk) } : n;
  };
  return walk(doc);
}

/** 주소에서 파일 이름 (없으면 '이미지 n.확장자') */
export function imageFileName(src: string, mime: string, n: number): string {
  const ext = mime.split('/')[1]?.replace('jpeg', 'jpg').replace('svg+xml', 'svg') ?? 'img';
  try {
    const last = decodeURIComponent(new URL(src).pathname.split('/').pop() ?? '');
    if (last && /\.[a-z0-9]{2,5}$/i.test(last)) return cleanFileName(last);
  } catch {
    /* 이상한 주소 */
  }
  return `이미지 ${n}.${ext}`;
}

/**
 * 응답 본문을 max 바이트까지만 읽는다. 넘으면 받다가 끊고 null — 페이지가 가리키는 아주 큰 그림·파일을
 * 통째로 메모리에 올렸다가 '너무 큼'으로 버리지 않게 (휴대폰은 앱이 꺼질 수 있다).
 * 크기(content-length)를 미리 알려 주면 본문을 받지도 않는다. 스트림이 없는 환경(React Native)은 크기 확인 뒤 한 번에 읽는다.
 */
export async function readLimited(res: Response, max: number = LIMITS.RESOURCE_SIZE_MAX): Promise<Uint8Array | null> {
  const len = Number(res.headers.get('content-length') ?? '');
  if (len > max) {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!res.body) {
    const all = new Uint8Array(await res.arrayBuffer());
    return all.byteLength > max ? null : all;
  }
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

/** 이미지 바이트를 첨부로 쓸 수 있는지 (형식·크기) — 쓸 수 없으면 이유 */
export function checkImage(bytes: Uint8Array, mime: string): string | null {
  if (!isImageMime(mime)) return '이미지가 아님';
  if (bytes.byteLength === 0) return '비어 있음';
  if (bytes.byteLength > LIMITS.RESOURCE_SIZE_MAX) return '너무 큼';
  return null;
}

/** 태그 이름들 → 있는 태그 guid / 새로 만들 이름 (대소문자 무시, 중복 제거) */
export function resolveTags(names: string[], existing: { guid: string; name: string }[]): { guids: string[]; create: string[] } {
  const byName = new Map(existing.map((t) => [t.name.toLowerCase(), t.guid]));
  const guids: string[] = [];
  const create: string[] = [];
  const seen = new Set<string>();
  for (const raw of names) {
    const name = raw.trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const g = byName.get(name.toLowerCase());
    if (g) guids.push(g);
    else create.push(validateTagName(name));
  }
  return { guids, create };
}

/** '태그1, 태그2' → 이름 목록 */
export const splitTags = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

/** 북마크: 제목 링크, 설명, 대표 이미지 */
export function bookmarkDoc(o: { url: string; title: string; description?: string; image?: string; siteName?: string }): PMNode {
  const content: PMNode[] = [];
  if (o.image && /^https?:\/\//i.test(o.image)) content.push({ type: IMAGE_NODE, attrs: { src: o.image, alt: o.title } });
  content.push({ type: 'paragraph', content: [{ type: 'text', text: o.title || o.url, marks: [{ type: 'bold' }, { type: 'link', attrs: { href: o.url } }] }] });
  if (o.description?.trim()) content.push(para(o.description.trim()));
  content.push({ type: 'paragraph', content: [{ type: 'text', text: o.siteName?.trim() || hostOf(o.url), marks: [{ type: 'link', attrs: { href: o.url } }] }] });
  return { type: 'doc', content };
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** 화면에 보일 주소 (한글 주소는 풀어서) */
export function displayUrl(url: string): string {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
}

/** 원본 링크 한 줄 (노트 맨 위, 제목 바로 밑에 보인다) */
export const sourceLine = (url: string): PMNode => ({ type: 'paragraph', content: [{ type: 'text', text: displayUrl(url), marks: [{ type: 'link', attrs: { href: url } }] }] });

/** 문서 어딘가에 이 주소로 가는 링크가 있나 (북마크·PDF·링크 저장은 이미 들어 있다) */
export function hasLinkTo(doc: PMNode, url: string): boolean {
  const walk = (n: PMNode): boolean => !!n.marks?.some((m) => m.type === 'link' && m.attrs?.href === url) || !!n.content?.some(walk);
  return walk(doc);
}

/** 문서 첫 줄이 원본 링크인가 (그러면 편집기 위쪽의 '원본' 표시는 겹치므로 숨긴다) */
export function startsWithSource(doc: PMNode | null | undefined, url: string | undefined): boolean {
  const first = doc?.content?.[0];
  return !!url && first?.type === 'paragraph' && !!first.content?.length && first.content.every((c) => c.marks?.some((m) => m.type === 'link' && m.attrs?.href === url));
}

/** 맨 위: 원본 링크(없을 때만) → 메모(빈 줄로 나눈 문단 + 구분선) → 본문 */
function withHead(doc: PMNode, url?: string, comment?: string): PMNode {
  const head: PMNode[] = [];
  if (url && !hasLinkTo(doc, url)) head.push(sourceLine(url));
  const text = comment?.trim();
  if (text) head.push(...text.split(/\n+/).map((l) => para(l.trim())).filter((p) => p.content), { type: 'horizontalRule' });
  return head.length ? { ...doc, content: [...head, ...(doc.content ?? [])] } : doc;
}

/** 저장할 노트 (서버 동기화 형식, usn·dirty는 서버가 붙인다) */
export function buildClipNote(o: {
  title: string;
  doc: PMNode;
  url?: string;
  notebookGuid: string;
  tagGuids: string[];
  comment?: string;
  now?: number;
  guid?: string;
}): Omit<Note, 'usn' | 'dirty'> {
  const now = o.now ?? Date.now();
  const url = o.url && /^https?:\/\//i.test(o.url) ? o.url : undefined;
  const content = withHead(o.doc.content?.length ? o.doc : { type: 'doc', content: [para()] }, url, o.comment);
  const s = summarize(content);
  if (s.contentLength > LIMITS.NOTE_CONTENT_MAX) throw new ApiError('페이지가 너무 깁니다. 본문만 또는 선택 영역으로 저장해 보세요.', 413);
  if (s.resources.length > LIMITS.NOTE_RESOURCES_MAX) throw new ApiError('이미지가 너무 많습니다.', 413);
  return {
    guid: o.guid ?? newGuid(),
    notebookGuid: o.notebookGuid,
    title: normalizeNoteTitle(o.title || (url ? hostOf(url) : '')),
    content,
    ...s,
    created: now,
    updated: now,
    deleted: null,
    active: true,
    tagGuids: o.tagGuids.slice(0, LIMITS.NOTE_TAGS_MAX),
    attributes: { source: CLIP_SOURCE, ...(url ? { sourceURL: url } : {}), sourceApplication: 'note 웹 클리퍼' },
  };
}

/** 클리퍼가 부르는 서버 API */
export class ClipApi {
  constructor(private http: Http, private bin: BinHttp) {}

  targets(): Promise<ClipTargets> {
    return this.http('GET', '/api/clip/targets') as Promise<ClipTargets>;
  }

  private async create(kind: 'note' | 'notebook' | 'tag', entity: { guid: string }): Promise<number> {
    const r = (await this.http('PUT', `/api/sync/${kind}/${seg(entity.guid)}`, { entity, expectedUsn: 0 })) as { ok: boolean; usn?: number };
    if (!r.ok) throw new ApiError('같은 항목이 이미 서버에 있습니다. 다시 시도하세요.', 409);
    return r.usn ?? 0;
  }

  /** 노트북이 하나도 없는 새 계정이면 기본 노트북을 만든다 */
  async ensureNotebook(t: ClipTargets, want?: string | null, now = Date.now()): Promise<string> {
    if (want && t.notebooks.some((n) => n.guid === want)) return want;
    const def = t.notebooks.find((n) => n.isDefault) ?? t.notebooks[0];
    if (def) return def.guid;
    const nb: Omit<Notebook, 'usn' | 'dirty'> = { guid: newGuid(), name: DEFAULT_NOTEBOOK_NAME, stack: null, isDefault: true, created: now, updated: now };
    await this.create('notebook', nb);
    t.notebooks.push({ guid: nb.guid, name: nb.name, stack: null, isDefault: true });
    return nb.guid;
  }

  async createTags(names: string[]): Promise<string[]> {
    const out: string[] = [];
    for (const name of names) {
      const tag: Omit<Tag, 'usn' | 'dirty'> = { guid: newGuid(), name, parentGuid: null };
      await this.create('tag', tag);
      out.push(tag.guid);
    }
    return out;
  }

  async uploadFile(bytes: Uint8Array, mime: string): Promise<string> {
    const hash = md5Bytes(bytes);
    await this.bin.put(`/api/files/${seg(hash)}`, bytes, mime);
    return hash;
  }

  saveNote(note: Omit<Note, 'usn' | 'dirty'>): Promise<number> {
    return this.create('note', note);
  }
}
