/**
 * 휴대폰 공유 메뉴 → 노트 저장 (app/expo-sharing.tsx가 부른다).
 * 규칙(무엇을 어떤 노트로)은 @core/shareIn, 여기는 파일 읽기·이미지 내려받기·저장.
 * 모두 이 기기에 먼저 저장하고(오프라인에서도 됨), 서버 연결이면 평소 동기화가 올린다.
 */
import { buildClipNote, bookmarkDoc, checkImage, imageFileName, imageSources, MAX_CLIP_IMAGES, replaceImages, type StoredImage } from '@core/clip';
import type { PMNode } from '@core/enex';
import { textBlocks, sharedDoc, titleFromText, type SharedFile } from '@core/shareIn';
import type { Note } from '@core/types';
import { fileNode } from './pick';
import { createNote, storeFile } from './store';

export const SHARE_SOURCE = 'mobile.share';
const APP_NAME = 'note 휴대폰 공유';
const IMAGE_TIMEOUT_MS = 15_000;

const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

async function fetchImage(src: string, n: number): Promise<StoredImage | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), IMAGE_TIMEOUT_MS);
  try {
    const r = await fetch(src, { signal: ctl.signal });
    if (!r.ok) return null;
    const mime = (r.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (checkImage(bytes, mime)) return null;
    return { hash: storeFile(bytes, mime), mime, size: bytes.byteLength, fileName: imageFileName(src, mime, n) };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 본문의 그림 주소를 내려받아 첨부로 (못 받은 것은 주소 그대로 둔다). 4개씩 나눠 받는다 */
async function storeImages(doc: PMNode): Promise<PMNode> {
  const srcs = imageSources(doc).slice(0, MAX_CLIP_IMAGES);
  const stored = new Map<string, StoredImage>();
  for (let i = 0; i < srcs.length; i += 4) {
    const part = srcs.slice(i, i + 4);
    const got = await Promise.all(part.map((s, j) => fetchImage(s, i + j + 1)));
    got.forEach((g, j) => g && stored.set(part[j], g));
  }
  return replaceImages(doc, stored);
}

/** 주소 → 웹 클리퍼처럼 본문(못 뽑았으면 북마크)으로 노트. comment는 맨 위 메모 */
export async function saveClip(o: { url: string; comment: string; page: { title: string; doc: PMNode } | null; pageTitle?: string }): Promise<Note> {
  const title = (o.page?.title || o.pageTitle || '').trim();
  let doc = o.page?.doc ?? bookmarkDoc({ url: o.url, title: title || o.url });
  doc = await storeImages(doc);
  // 크기 검사·제목 다듬기는 확장과 같은 규칙을 쓴다 (노트북·태그는 이 기기 것으로 다시 정함)
  const built = buildClipNote({ title, doc, url: o.url, notebookGuid: '', tagGuids: [] });
  let content = built.content as PMNode;
  if (o.comment.trim()) content = { ...content, content: [...textBlocks(o.comment.trim()), { type: 'horizontalRule' }, ...(content.content ?? [])] };
  return createNote(undefined, {
    title: built.title,
    content,
    attributes: { source: SHARE_SOURCE, sourceURL: built.attributes.sourceURL, sourceApplication: APP_NAME },
  });
}

/** 글·사진·파일 → 노트. 읽지 못한 파일은 건너뛰고 몇 개인지 돌려준다 */
export async function saveShared(o: { text: string; files: SharedFile[] }): Promise<{ note: Note; skipped: string[] }> {
  const nodes: PMNode[] = [];
  const skipped: string[] = [];
  for (const f of o.files) {
    try {
      const n = await fileNode(f.uri, f.name, f.mime);
      nodes.push({ type: n.type, attrs: n.attrs as Record<string, unknown> });
    } catch (e) {
      skipped.push(e instanceof Error ? e.message : f.name);
    }
  }
  if (!nodes.length && !o.text.trim()) throw new Error(skipped[0] ?? '받은 내용이 없습니다.');
  const fallback = nodes.length ? `${nodes.every((n) => n.type === 'image') ? '사진' : '파일'} ${stamp()}` : `공유 ${stamp()}`;
  const note = createNote(undefined, {
    title: titleFromText(o.text, fallback),
    content: sharedDoc(o.text, nodes),
    attributes: { source: SHARE_SOURCE, sourceApplication: APP_NAME },
  });
  return { note, skipped };
}
