/**
 * 휴대폰 공유 메뉴로 받은 것 → 노트 (모바일 앱의 '공유 대상', expo-sharing).
 * 화면·네이티브와 무관한 규칙만 여기 둔다 (vitest로 시험).
 * - 주소 하나(앞뒤에 짧은 글이 붙어도)면 웹 클리퍼처럼 본문을 가져와 저장하고, 붙은 글은 맨 위 메모로
 * - 글이면 글 노트 (안의 주소는 링크로)
 * - 사진·파일이면 첨부 노트 (글이 같이 오면 위에)
 */
import { IMAGE_NODE } from './files';
import type { PMNode } from './enex';
import { hostOf } from './clip';

/** expo-sharing의 SharePayload/ResolvedSharePayload 중 쓰는 칸만 */
export interface SharedItem {
  value: string;
  shareType: 'text' | 'url' | 'audio' | 'image' | 'video' | 'file';
  mimeType?: string;
  contentUri?: string | null;
  contentMimeType?: string | null;
  originalName?: string | null;
  contentSize?: number | null;
}

export interface SharedFile {
  uri: string;
  mime: string;
  name: string;
}

export type SharePlan =
  | { kind: 'clip'; url: string; comment: string }
  | { kind: 'note'; text: string; files: SharedFile[] }
  | { kind: 'empty' };

const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;
/** 주소 끝에 붙기 쉬운 문장 부호는 뺀다 */
const trimUrl = (u: string) => u.replace(/[),.;:!?\]}>」』"'”’]+$/u, '');

export function findUrls(text: string): string[] {
  return [...text.matchAll(URL_RE)].map((m) => trimUrl(m[0])).filter((u) => {
    try {
      return /^https?:$/.test(new URL(u).protocol);
    } catch {
      return false;
    }
  });
}

/** 메모로 붙여도 될 만큼 짧은 글 (유튜브 '제목 + 주소' 같은 것). 길면 글 노트로 */
const SHORT_COMMENT = 280;

/** 받은 것들을 어떻게 저장할지 */
export function planShare(items: SharedItem[]): SharePlan {
  const texts: string[] = [];
  const files: SharedFile[] = [];
  for (const it of items) {
    if (it.shareType === 'text' || it.shareType === 'url') {
      if (it.value?.trim()) texts.push(it.value.trim());
      continue;
    }
    const uri = it.contentUri || it.value;
    if (!uri) continue;
    const mime = it.contentMimeType || it.mimeType || 'application/octet-stream';
    files.push({ uri, mime, name: it.originalName || fileNameFromUri(uri, mime) });
  }
  const text = texts.join('\n\n');
  if (!files.length) {
    const urls = findUrls(text);
    if (urls.length === 1) {
      const rest = text
        .replace(urls[0], '')
        .split('\n')
        .map((l) => l.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join('\n');
      if (rest.length <= SHORT_COMMENT) return { kind: 'clip', url: urls[0], comment: sameAsUrl(rest, urls[0]) ? '' : rest };
    }
    if (!text) return { kind: 'empty' };
  }
  return { kind: 'note', text, files };
}

/** 'https://a.com/x' 같은 남은 조각이 주소와 같으면 메모로 붙이지 않는다 */
function sameAsUrl(rest: string, url: string) {
  return !rest || url.includes(rest) || hostOf(url) === rest;
}

export function fileNameFromUri(uri: string, mime: string): string {
  let last = '';
  try {
    last = decodeURIComponent(uri.split(/[?#]/)[0].split('/').pop() ?? '');
  } catch {
    last = '';
  }
  if (last && /\.[a-z0-9]{2,5}$/i.test(last)) return last.slice(0, 120);
  const ext = (mime.split('/')[1] ?? 'bin').replace('jpeg', 'jpg').replace(/[^a-z0-9]/gi, '').slice(0, 5) || 'bin';
  return `${mime.startsWith('image/') ? '사진' : '파일'}.${ext}`;
}

const para = (content?: PMNode[]): PMNode => (content?.length ? { type: 'paragraph', content } : { type: 'paragraph' });

/** 글 한 줄 → 문단 (주소는 링크로) */
function lineToPara(line: string): PMNode {
  const out: PMNode[] = [];
  let at = 0;
  for (const m of line.matchAll(URL_RE)) {
    const url = trimUrl(m[0]);
    const i = m.index ?? 0;
    if (i > at) out.push({ type: 'text', text: line.slice(at, i) });
    out.push({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href: url } }] });
    at = i + url.length;
  }
  if (at < line.length) out.push({ type: 'text', text: line.slice(at) });
  return para(out);
}

/** 받은 글 → 문서 블록 (줄마다 문단) */
export function textBlocks(text: string): PMNode[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => lineToPara(l.replace(/\s+$/, '')));
}

/** 글 노트 제목: 첫 줄 (주소뿐이면 사이트 이름) */
export function titleFromText(text: string, fallback: string): string {
  const first = text.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  if (!first) return fallback;
  const urls = findUrls(first);
  if (urls.length === 1 && first === urls[0]) return hostOf(urls[0]);
  return first.length > 80 ? `${first.slice(0, 80)}…` : first;
}

// ── 페이지에서 받은 문서 거르기 ─────────────────────────────────────────────
// 휴대폰은 숨긴 WebView 안에서 그 페이지 자신의 문맥으로 본문을 뽑는다(확장의 격리된 세계가 없다).
// 그래서 페이지가 결과를 바꿔치기할 수 있다고 보고, 편집기가 읽을 수 있는 노드·속성만 남긴다:
// 이 기기의 다른 첨부(hash)를 가리키는 그림·첨부, 이상한 링크, 모르는 노드는 버린다.

const BLOCKS = new Set(['paragraph', 'heading', 'blockquote', 'bulletList', 'orderedList', 'listItem', 'taskList', 'taskItem', 'codeBlock', 'horizontalRule', 'table', 'tableRow', 'tableCell', 'tableHeader', 'hardBreak', 'text', IMAGE_NODE]);
const MARKS = new Set(['bold', 'italic', 'underline', 'strike', 'code', 'link', 'highlight', 'subscript', 'superscript', 'textStyle']);
const LINK_OK = /^(https?:|mailto:|tel:)/i;
const MAX_NODES = 60_000;

function cleanAttrs(a: unknown): Record<string, unknown> | undefined {
  if (!a || typeof a !== 'object') return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(a as Record<string, unknown>)) {
    if (k === 'hash') continue;
    if (v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[k] = v;
    else if (typeof v === 'string' && v.length <= 4000) out[k] = v;
    else if (Array.isArray(v) && v.length <= 64 && v.every((x) => x === null || (typeof x === 'number' && Number.isFinite(x)))) out[k] = v;
  }
  return out;
}

/** 페이지가 돌려준 문서를 편집기에 넣어도 되는 모양으로 (못 쓰면 null) */
export function cleanClipDoc(raw: unknown): PMNode | null {
  if (!raw || typeof raw !== 'object' || (raw as PMNode).type !== 'doc') return null;
  let count = 0;
  const walk = (n: unknown, depth: number): PMNode[] => {
    if (!n || typeof n !== 'object' || ++count > MAX_NODES || depth > 40) return [];
    const node = n as PMNode;
    const kids = Array.isArray(node.content) ? node.content.flatMap((c) => walk(c, depth + 1)) : undefined;
    if (!BLOCKS.has(node.type)) return kids ?? []; // 모르는 노드는 벗겨 내고 안만 남긴다
    if (node.type === 'text') {
      if (typeof node.text !== 'string' || !node.text) return [];
      const marks = Array.isArray(node.marks)
        ? (node.marks as PMNode[]).filter((m) => m && MARKS.has(m.type) && (m.type !== 'link' || (typeof m.attrs?.href === 'string' && LINK_OK.test(m.attrs.href)))).map((m) => ({ type: m.type, ...(m.attrs ? { attrs: cleanAttrs(m.attrs) } : {}) }))
        : undefined;
      return [{ type: 'text', text: node.text.slice(0, 100_000), ...(marks?.length ? { marks } : {}) }];
    }
    const attrs = cleanAttrs(node.attrs);
    if (node.type === IMAGE_NODE) {
      const src = typeof attrs?.src === 'string' ? attrs.src : '';
      if (!/^https?:\/\//i.test(src)) return [];
      return [{ type: IMAGE_NODE, attrs: { src, alt: typeof attrs?.alt === 'string' ? attrs.alt : null } }];
    }
    return [{ type: node.type, ...(attrs && Object.keys(attrs).length ? { attrs } : {}), ...(kids?.length ? { content: kids } : {}) }];
  };
  const content = walk(raw, 0).filter((n) => n.type !== 'text' && n.type !== 'hardBreak');
  if (count > MAX_NODES) return null;
  return { type: 'doc', content: content.length ? content : [para()] };
}

/** 받은 사진·파일 노드 앞뒤로 글을 붙인 문서 */
export function sharedDoc(text: string, fileNodes: PMNode[]): PMNode {
  const content = [...(text.trim() ? textBlocks(text.trim()) : []), ...fileNodes];
  return { type: 'doc', content: [...content, para()] };
}

export interface PageResult {
  title: string;
  doc: PMNode;
}

const MAX_MESSAGE = 16 * 1024 * 1024;

/** 숨긴 WebView의 페이지가 보낸 메시지 → 결과 (우리 메시지가 아니면 undefined, 실패 보고면 null) */
export function readClipMessage(data: unknown): PageResult | null | undefined {
  if (typeof data !== 'string' || data.length > MAX_MESSAGE) return undefined;
  let m: { type?: unknown; ok?: unknown; title?: unknown; doc?: unknown };
  try {
    m = JSON.parse(data);
  } catch {
    return undefined;
  }
  if (!m || typeof m !== 'object' || m.type !== 'noteClip') return undefined;
  if (m.ok !== true) return null;
  const doc = cleanClipDoc(m.doc);
  return doc ? { title: typeof m.title === 'string' ? m.title.trim().slice(0, 500) : '', doc } : null;
}
