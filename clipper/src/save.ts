/**
 * 저장 흐름 (배경 스크립트): 페이지 뽑기 → 이미지 내려받아 내 서버에 올리기 → 태그 만들기 → 노트 저장.
 * 팝업이 닫혀도 배경에서 끝까지 한다.
 */
import { ApiError, createBinHttp, createHttp } from '../../src/core/api';
import {
  ClipApi, MAX_CLIP_IMAGES, bookmarkDoc, readLimited, pdfDoc, pdfFileName, buildClipNote, checkImage, imageFileName, imageSources, replaceImages, resolveTags,
  type ClipMode, type PageClip, type StoredImage,
} from '../../src/core/clip';
import { IMAGE_NODE, isImageMime } from '../../src/core/files';
import type { PMNode } from '../../src/core/enex';
import { loadSettings, saveSettings } from './settings';

export interface ClipRequest {
  tabId: number;
  windowId?: number;
  mode: ClipMode;
  /** 비우면 페이지 제목 */
  title?: string;
  notebookGuid?: string | null;
  tags?: string[];
  comment?: string;
}

export interface ClipResult {
  ok: boolean;
  error?: string;
  guid?: string;
  title?: string;
  openUrl?: string;
  images?: { saved: number; failed: number };
  fellBack?: boolean;
}

/** 지금 로그인된 서버 API (없으면 오류) */
export async function api(): Promise<{ api: ClipApi; serverUrl: string }> {
  const s = await loadSettings();
  if (!s.serverUrl || !s.token) throw new ApiError('먼저 클리퍼에서 서버에 로그인하세요.', 401);
  const opts = {
    baseUrl: s.serverUrl,
    token: () => s.token,
    // 로그인이 끊겼으면 토큰을 지워 팝업이 다시 로그인 화면을 보여 주게 한다
    onUnauthorized: () => void saveSettings({ token: null }),
  };
  return { api: new ClipApi(createHttp(opts), createBinHttp(opts)), serverUrl: s.serverUrl };
}

/** 페이지 안에서 뽑기 */
async function extract(tabId: number, mode: Exclude<ClipMode, 'screenshot' | 'pdf'>): Promise<PageClip & { fellBack?: boolean }> {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: (m: string) => window.__noteClip?.(m as never), args: [mode] });
  const r = res?.result as ({ ok: true } & PageClip & { fellBack?: boolean }) | { ok: false; error: string } | undefined;
  if (!r) throw new Error('이 페이지는 읽을 수 없습니다.');
  if (!r.ok) throw new Error(`페이지를 읽지 못했습니다: ${r.error}`);
  return r;
}

const dataUrlBytes = (u: string) => Uint8Array.from(atob(u.split(',')[1] ?? ''), (c) => c.charCodeAt(0));

async function dims(bytes: Uint8Array, mime: string): Promise<{ width: number | null; height: number | null }> {
  try {
    const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
    const d = { width: bmp.width, height: bmp.height };
    bmp.close();
    return d;
  } catch {
    return { width: null, height: null };
  }
}

/** 이미지를 내려받아 올린다. 실패한 것은 주소로 남긴다(노트에서 원래 주소로 보임) */
export async function storeImages(a: ClipApi, doc: PMNode, fetcher: typeof fetch = fetch): Promise<{ doc: PMNode; saved: number; failed: number }> {
  const srcs = imageSources(doc).slice(0, MAX_CLIP_IMAGES);
  const stored = new Map<string, StoredImage>();
  let failed = 0;
  let n = 0;
  for (const src of srcs) {
    try {
      const res = await fetcher(src, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(String(res.status));
      const mime = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
      // 그림이 아니면(로그인 화면 HTML 등) 본문을 받지 않고, 25 MB를 넘으면 받다가 끊는다
      if (!isImageMime(mime)) throw new Error('not image');
      const bytes = await readLimited(res);
      if (!bytes || checkImage(bytes, mime)) throw new Error('not image');
      const hash = await a.uploadFile(bytes, mime);
      stored.set(src, { hash, mime, size: bytes.byteLength, fileName: imageFileName(src, mime, ++n), ...(await dims(bytes, mime)) });
    } catch {
      failed++;
    }
  }
  return { doc: replaceImages(doc, stored), saved: stored.size, failed: failed + Math.max(0, imageSources(doc).length - srcs.length) };
}

/** 오른쪽 클릭 '이미지 저장' / '링크 저장'에서 바로 쓰는 문서 */
export const imageDoc = (src: string): PMNode => ({ type: 'doc', content: [{ type: IMAGE_NODE, attrs: { src } }] });
export const linkDoc = (url: string, title: string) => bookmarkDoc({ url, title });

export async function clip(req: ClipRequest, page?: PageClip): Promise<ClipResult> {
  try {
    const { api: a, serverUrl } = await api();
    let got: PageClip & { fellBack?: boolean };
    if (page) got = page;
    else if (req.mode === 'screenshot') {
      const tab = await chrome.tabs.get(req.tabId);
      const shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      const bytes = dataUrlBytes(shot);
      const hash = await a.uploadFile(bytes, 'image/png');
      const d = await dims(bytes, 'image/png');
      got = {
        title: tab.title ?? '',
        url: tab.url ?? '',
        doc: { type: 'doc', content: [{ type: IMAGE_NODE, attrs: { hash, mime: 'image/png', size: bytes.byteLength, fileName: '화면 캡처.png', ...d } }, { type: 'paragraph' }] },
      };
    } else if (req.mode === 'pdf') {
      // PDF 보기 화면: 파일을 그대로 받아 첨부로 (로그인이 필요한 PDF도 브라우저 쿠키로 받는다)
      const tab = await chrome.tabs.get(req.tabId);
      const url = tab.url ?? '';
      const res = await fetch(url, { credentials: 'include', signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`PDF를 받지 못했습니다 (${res.status})`);
      const bytes = await readLimited(res);
      if (!bytes) throw new Error('PDF가 25 MB보다 큽니다.');
      if (String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-') throw new Error('PDF 파일이 아닙니다.');
      const hash = await a.uploadFile(bytes, 'application/pdf');
      const fileName = pdfFileName(url);
      got = { title: tab.title || fileName.replace(/\.pdf$/i, ''), url, doc: pdfDoc({ url, hash, size: bytes.byteLength, fileName }) };
    } else got = await extract(req.tabId, req.mode);

    const { doc, saved, failed } = await storeImages(a, got.doc);
    const targets = await a.targets();
    const notebookGuid = await a.ensureNotebook(targets, req.notebookGuid);
    const tags = resolveTags(req.tags ?? [], targets.tags);
    const newTags = await a.createTags(tags.create);
    const note = buildClipNote({ title: req.title?.trim() || got.title, doc, url: got.url, notebookGuid, tagGuids: [...tags.guids, ...newTags], comment: req.comment });
    await a.saveNote(note);
    await saveSettings({ lastNotebook: notebookGuid, ...(page ? {} : { lastMode: req.mode }) });
    return { ok: true, guid: note.guid, title: note.title, openUrl: `${serverUrl}/?note=${note.guid}`, images: { saved, failed }, fellBack: got.fellBack };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
