/**
 * 본문 속 첨부: 이미지(image)와 파일 카드(attachment). 노드에는 해시와 이름·형식·크기만 두고
 * 내용은 FileSource에서 읽는다. 붙여넣기·끌어 놓기로 파일을 넣는 것도 여기서 처리한다.
 */
import { readPhotoMeta } from '../core/exif';
import { rememberPhotoMeta } from '../core/photoFresh';
import { Extension, Node, mergeAttributes, type Editor } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, File as FileIcon, FileText, ImageOff, Loader2, PenLine } from 'lucide-react';
import { Annotator, type SketchPage } from './annotate/Annotator';
import { annotatedName, type Shape } from '../core/sketch';
import { ATTACHMENT_NODE, IMAGE_NODE, checkFileSize, cleanFileName, formatSize, guessMime, isImageMime } from '../core/files';
import type { FileSource } from './fileSource';
import { isDesktop } from '../desktop/platform';
import { openWithDefaultApp, saveFileAs } from '../desktop/bridge';
import { AiFileTools } from './ai/AiFileTools';
import { ImageCrop, type CropResult } from './ImageCrop';

/** 자른 그림 파일 이름: '사진.jpg' → '사진 (자름).jpg' */
export function croppedName(name: string | null | undefined, mime: string): string {
  const ext = mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1] || 'png';
  const base = (name || '그림').replace(/\.[a-z0-9]{1,5}$/i, '').replace(/ \(자름\)$/, '');
  return `${base} (자름).${ext}`;
}

export interface FileNodeOptions {
  source: FileSource | null;
  /** 넣다가 실패했을 때 알림 */
  onError(message: string): void;
  /** 첨부 아래 AI 도구(글자 인식·받아쓰기)를 보일지 — 내 노트 편집기에서만 */
  ai?: boolean;
  /** PDF 위에 그리기를 보일지 (휴대폰 편집기는 끔) */
  noPdfSketch?: boolean;
}

const ATTRS = {
  hash: { default: null },
  mime: { default: null },
  size: { default: null },
  fileName: { default: null },
};

const sourceOf = (p: ReactNodeViewProps) => (p.extension.options as FileNodeOptions).source;
const aiOn = (p: ReactNodeViewProps) => !!(p.extension.options as FileNodeOptions).ai;

function useFileUrl(source: FileSource | null, hash: string | null, mime?: string) {
  const [state, setState] = useState<{ url: string | null; loading: boolean }>({ url: null, loading: !!hash });
  useEffect(() => {
    let alive = true;
    if (!source || !hash) {
      setState({ url: null, loading: false });
      return;
    }
    setState((s) => ({ ...s, loading: true }));
    source.url(hash, mime).then(
      (url) => alive && setState({ url, loading: false }),
      () => alive && setState({ url: null, loading: false }),
    );
    return () => {
      alive = false;
    };
  }, [source, hash, mime]);
  return state;
}

/** 그리기 창 상태 (그림·PDF 공통) */
type Sketch = { title: string; pages: SketchPage[]; save(shapes: Shape[][]): Promise<void> };
const canSketch = (p: ReactNodeViewProps) => p.editor.isEditable && !!sourceOf(p)?.add;

function SketchButton({ onClick, busy, label = '위에 그리기' }: { onClick(): void; busy?: boolean; label?: string }) {
  return (
    <button type="button" title={`${label} (저장하면 그린 그림으로 바뀝니다 · 실행 취소로 원래대로)`} aria-label={label} onClick={onClick} className="sn-sketch-btn">
      {busy ? <Loader2 size={15} className="animate-spin" /> : <PenLine size={15} />}
      <span>그리기</span>
    </button>
  );
}

function ImageView(props: ReactNodeViewProps) {
  const a = props.node.attrs as { hash: string | null; src: string | null; mime: string | null; fileName: string | null; width: number | null; height: number | null; alt: string | null; align: 'left' | 'right' | null; caption: string | null };
  const ext = a.src && /^https?:\/\//i.test(a.src) ? a.src : null;
  const { url, loading } = useFileUrl(ext ? null : sourceOf(props), a.hash, a.mime ?? undefined);
  const src = ext ?? url;
  const ratio = a.width && a.height ? `${a.width} / ${a.height}` : undefined;
  const [sketch, setSketch] = useState<Sketch | null>(null);
  const [opening, setOpening] = useState(false);
  const onError = (props.extension.options as FileNodeOptions).onError;
  // 막 넣은 빈 그림판: 저장하지 않고 닫으면 그림판도 빼고 알린다
  const freshRef = useRef(false);
  const closeSketch = () => {
    setSketch(null);
    if (!freshRef.current) return;
    freshRef.current = false;
    const cancel = a.hash ? sketchCancel.get(a.hash) : undefined;
    if (a.hash) sketchCancel.delete(a.hash);
    props.deleteNode();
    cancel?.();
  };
  const openSketch = async (fresh = false) => {
    if (!url || !a.hash) return;
    freshRef.current = fresh;
    setOpening(true);
    try {
      const { imageSketch } = await import('./annotate/annotate');
      const sk = await imageSketch(url);
      setSketch({
        title: a.fileName || '그림',
        pages: sk.pages,
        save: async (shapes) => {
          const out = await sk.save(shapes);
          const hash = await sourceOf(props)!.add!(out.data, 'image/png');
          if (a.hash) sketchCancel.delete(a.hash);
          freshRef.current = false;
          props.updateAttributes({ hash, mime: 'image/png', size: out.data.byteLength, fileName: annotatedName(a.fileName, 'png'), width: out.width, height: out.height });
          setSketch(null);
        },
      });
    } catch (e) {
      freshRef.current = false;
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setOpening(false);
    }
  };
  // '/스케치'로 막 넣은 빈 그림판이면 바로 그리기 창을 연다
  useEffect(() => {
    const on = (ev: Event) => { if ((ev as CustomEvent<string>).detail === a.hash && url && pendingSketch === a.hash) { pendingSketch = null; void openSketch(true); } };
    window.addEventListener(SKETCH_EVENT, on);
    if (url && a.hash && pendingSketch === a.hash) { pendingSketch = null; void openSketch(true); }
    return () => window.removeEventListener(SKETCH_EVENT, on);
  }, [url, a.hash]);
  const editable = props.editor.isEditable;
  const setAlign = (align: 'left' | 'right' | null) => props.updateAttributes({ align });
  const [cropping, setCropping] = useState(false);
  const saveCrop = async (r: CropResult) => {
    const hash = await sourceOf(props)!.add!(r.data, r.mime);
    props.updateAttributes({ hash, mime: r.mime, size: r.data.byteLength, fileName: croppedName(a.fileName, r.mime), width: r.width, height: r.height });
    setCropping(false);
  };
  // 캡션: 고칠 수 있는 노트에선 그림을 고르거나 이미 캡션이 있으면 칸이 보인다
  const [capOpen, setCapOpen] = useState(false);
  const caption = a.caption ?? '';
  const showCaption = !!caption || (editable && (props.selected || capOpen));
  return (
    <NodeViewWrapper className={`sn-image ${props.selected ? 'is-selected' : ''} ${a.align ? `sn-float-${a.align}` : ''}`} data-drag-handle="">
      {src && !ext && canSketch(props) && <SketchButton onClick={() => void openSketch()} busy={opening} label="그림 위에 그리기" />}
      {editable && props.selected && (
        <div className="sn-image-align" role="group" aria-label="그림 배치">
          <button type="button" aria-pressed={a.align === 'left'} title="왼쪽에 띄우고 글이 오른쪽으로 감싸기" onMouseDown={(e) => e.preventDefault()} onClick={() => setAlign('left')}>왼쪽</button>
          <button type="button" aria-pressed={!a.align} title="한 줄을 다 쓰기" onMouseDown={(e) => e.preventDefault()} onClick={() => setAlign(null)}>가운데</button>
          <button type="button" aria-pressed={a.align === 'right'} title="오른쪽에 띄우고 글이 왼쪽으로 감싸기" onMouseDown={(e) => e.preventDefault()} onClick={() => setAlign('right')}>오른쪽</button>
          {src && !ext && canSketch(props) && (
            <>
              <span className="sn-image-sep" />
              <button type="button" title="사진 자르기·돌리기" onMouseDown={(e) => e.preventDefault()} onClick={() => setCropping(true)}>자르기</button>
            </>
          )}
        </div>
      )}
      {cropping && url && <ImageCrop url={url} mime={a.mime} title={a.fileName || '그림'} onSave={saveCrop} onClose={() => setCropping(false)} />}
      {sketch && <Annotator title={sketch.title} pages={sketch.pages} onSave={(sh) => sketch.save(sh).catch((e) => onError(`저장하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`))} onClose={closeSketch} />}
      {src ? (
        <img src={src} alt={a.alt ?? a.fileName ?? ''} width={a.width ?? undefined} height={a.height ?? undefined} draggable={false} />
      ) : (
        <div className="sn-image-missing" style={{ aspectRatio: ratio, maxWidth: a.width ? `${a.width}px` : undefined }}>
          {loading ? <Loader2 size={18} className="animate-spin" /> : <ImageOff size={18} />}
          <span>{loading ? '이미지를 불러오는 중…' : '이미지를 불러오지 못했습니다 (오프라인이거나 아직 올라가지 않음)'}</span>
        </div>
      )}
      {showCaption &&
        (editable ? (
          <input
            className="sn-image-caption"
            aria-label="그림 캡션"
            placeholder="캡션 넣기"
            value={caption}
            maxLength={500}
            onFocus={() => setCapOpen(true)}
            onBlur={() => setCapOpen(false)}
            onChange={(e) => props.updateAttributes({ caption: e.target.value || null })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === 'Escape') {
                e.preventDefault();
                // 그림 다음 자리로 돌아가 이어 쓰기
                const pos = props.getPos();
                if (typeof pos === 'number') props.editor.chain().focus().setTextSelection(pos + props.node.nodeSize).run();
              }
            }}
          />
        ) : (
          <p className="sn-image-caption">{caption}</p>
        ))}
      {aiOn(props) && <AiFileTools props={props} hash={a.hash} mime={a.mime} />}
    </NodeViewWrapper>
  );
}

const SKETCH_EVENT = 'sn-open-sketch';
let pendingSketch: string | null = null;
/** 빈 그림판을 저장하지 않고 닫았을 때 부를 것 (그림판 hash별) */
const sketchCancel = new Map<string, () => void>();

/** '/스케치': 빈 그림판(흰 PNG)을 넣고 바로 그리기 창을 연다 */
export async function insertSketch(editor: Editor, source: FileSource | null, onError: (m: string) => void, pos?: number, onCancel?: () => void) {
  if (!source?.add) return onError('여기에는 그림을 넣을 수 없습니다.');
  const w = 1200, h = 800;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, w, h);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
  if (!blob) return onError('그림판을 만들지 못했습니다.');
  const data = await blob.arrayBuffer();
  const hash = await source.add(data, 'image/png');
  pendingSketch = hash;
  if (onCancel) sketchCancel.set(hash, onCancel);
  else sketchCancel.delete(hash);
  const node = { type: IMAGE_NODE, attrs: { hash, mime: 'image/png', size: data.byteLength, fileName: '스케치.png', width: w, height: h } };
  const chain = editor.chain().focus();
  (pos != null ? chain.insertContentAt(pos, node) : chain.insertContent(node)).run();
  window.dispatchEvent(new CustomEvent(SKETCH_EVENT, { detail: hash }));
}

/** 새 창에서 열어도 되는 형식 (그 밖은 내려받기만) */
const OPENABLE = /^(application\/pdf|image\/(png|jpeg|gif|webp|bmp|avif)|text\/plain|audio\/|video\/)/;

function AttachmentView(props: ReactNodeViewProps) {
  const a = props.node.attrs as { hash: string | null; mime: string | null; size: number | null; fileName: string | null };
  const source = sourceOf(props);
  const [busy, setBusy] = useState(false);
  const name = a.fileName || '파일';
  const mime = a.mime || 'application/octet-stream';
  const get = async () => {
    if (!source || !a.hash) return null;
    setBusy(true);
    try {
      return await source.url(a.hash, mime);
    } finally {
      setBusy(false);
    }
  };
  const fail = () => (props.extension.options as FileNodeOptions).onError('파일을 불러오지 못했습니다. 인터넷 연결을 확인하세요.');
  /** 데스크톱 앱: 내용을 읽어 저장 위치를 묻거나(내려받기) 기본 앱으로 연다(열기) */
  const desktop = async (act: 'save' | 'open') => {
    if (!source || !a.hash) return;
    setBusy(true);
    try {
      const f = await source.read(a.hash).catch(() => null);
      if (!f) return fail();
      const blob = new Blob([f.data], { type: mime });
      await (act === 'save' ? saveFileAs(name, blob) : openWithDefaultApp(name, blob));
    } catch {
      (props.extension.options as FileNodeOptions).onError('파일을 저장하거나 열지 못했습니다.');
    } finally {
      setBusy(false);
    }
  };
  const download = async () => {
    if (isDesktop) return desktop('save');
    const url = await get().catch(() => null);
    if (!url) return fail();
    const el = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.appendChild(el);
    el.click();
    el.remove();
  };
  const open = async () => {
    if (isDesktop) return desktop('open');
    const url = await get().catch(() => null);
    if (!url) return fail();
    window.open(url, '_blank', 'noopener');
  };
  const [sketch, setSketch] = useState<Sketch | null>(null);
  const openSketch = async () => {
    if (!source || !a.hash) return;
    setBusy(true);
    try {
      const f = await source.read(a.hash).catch(() => null);
      if (!f) return fail();
      const { pdfSketch } = await import('./annotate/annotatePdf');
      const sk = await pdfSketch(f.data);
      if (sk.total > sk.pages.length) (props.extension.options as FileNodeOptions).onError(`앞의 ${sk.pages.length}쪽까지만 그릴 수 있습니다 (전체 ${sk.total}쪽).`);
      setSketch({
        title: name,
        pages: sk.pages,
        save: async (shapes) => {
          const data = await sk.save(shapes);
          const hash = await source.add!(data, 'application/pdf');
          props.updateAttributes({ hash, mime: 'application/pdf', size: data.byteLength, fileName: annotatedName(a.fileName, 'pdf') });
          setSketch(null);
        },
      });
    } catch (e) {
      (props.extension.options as FileNodeOptions).onError(`PDF를 열지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };
  const Icon = mime.startsWith('text/') || mime === 'application/pdf' ? FileText : FileIcon;
  return (
    <NodeViewWrapper className="sn-attachment-wrap" data-drag-handle="" contentEditable={false}>
    <div className={`sn-attachment ${props.selected ? 'is-selected' : ''}`}>
      <span className="sn-attachment-icon"><Icon size={20} /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-medium text-ink">{name}</span>
        <span className="block text-[12px] text-ink-3">{[mime.split('/')[1]?.toUpperCase().slice(0, 12), a.size != null ? formatSize(a.size) : null].filter(Boolean).join(' · ')}</span>
      </span>
      {busy && <Loader2 size={16} className="animate-spin text-ink-3" />}
      {mime === 'application/pdf' && canSketch(props) && !(props.extension.options as FileNodeOptions).noPdfSketch && (
        <button type="button" title="PDF 위에 그리기 (저장하면 주석을 넣은 PDF로 바뀝니다)" aria-label={`${name} 위에 그리기`} onClick={openSketch} className="sn-attachment-btn"><PenLine size={16} /></button>
      )}
      {OPENABLE.test(mime) && (
        <button type="button" title="새 창에서 열기" aria-label={`${name} 열기`} onClick={open} className="sn-attachment-btn"><ExternalLink size={16} /></button>
      )}
      <button type="button" title="내려받기" aria-label={`${name} 내려받기`} onClick={download} className="sn-attachment-btn"><Download size={16} /></button>
    </div>
    {sketch && <Annotator title={sketch.title} pages={sketch.pages} onSave={(sh) => sketch.save(sh).catch((e) => (props.extension.options as FileNodeOptions).onError(`저장하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`))} onClose={() => setSketch(null)} />}
    {mime.startsWith('audio/') && <AudioPlayer source={source} hash={a.hash} mime={mime} />}
    {aiOn(props) && <AiFileTools props={props} hash={a.hash} mime={a.mime} />}
    </NodeViewWrapper>
  );
}

/** 녹음·소리 첨부는 카드 아래에서 바로 들을 수 있게 */
function AudioPlayer({ source, hash, mime }: { source: FileSource | null; hash: string | null; mime: string }) {
  const { url } = useFileUrl(source, hash, mime);
  return url ? <audio controls preload="metadata" src={url} className="sn-audio" /> : null;
}

/** <img>에서 그림 속성 읽기 (노트 첨부면 hash, 웹 그림이면 주소) */
function imageAttrsOf(e: HTMLElement): Record<string, unknown> | false {
  const hash = e.getAttribute('data-hash');
  const src = e.getAttribute('src');
  const al = e.getAttribute('data-align');
  const align = al === 'left' || al === 'right' ? al : null;
  if (hash && /^[0-9a-f]{32}$/.test(hash)) return { hash, mime: e.getAttribute('data-mime'), fileName: e.getAttribute('data-file-name'), align };
  // 웹에서 복사한 그림은 주소만 둔다 (data:, blob: 주소는 버림)
  if (src && /^https?:\/\//i.test(src)) return { src, alt: e.getAttribute('alt') };
  return false;
}

export const ImageNode = Node.create<FileNodeOptions>({
  name: IMAGE_NODE,
  group: 'block',
  atom: true,
  draggable: true,
  addOptions: () => ({ source: null, onError: () => {}, ai: false }),
  addAttributes: () => ({ ...ATTRS, width: { default: null }, height: { default: null }, src: { default: null }, alt: { default: null }, align: { default: null }, caption: { default: null } }),
  parseHTML: () => [
    {
      // 캡션이 있는 그림: <figure data-sn-image><img …><figcaption>…</figcaption></figure>
      tag: 'figure[data-sn-image]',
      priority: 60,
      getAttrs: (el) => {
        const e = el as HTMLElement;
        const img = e.querySelector('img');
        const attrs = img ? imageAttrsOf(img) : false;
        if (!attrs) return false;
        const caption = e.querySelector('figcaption')?.textContent?.trim() || null;
        return { ...attrs, caption };
      },
    },
    {
      tag: 'img',
      getAttrs: (el) => imageAttrsOf(el as HTMLElement),
    },
  ],
  renderHTML: ({ node, HTMLAttributes }) => {
    const img = [
      'img',
      mergeAttributes(
        { 'data-hash': node.attrs.hash, 'data-mime': node.attrs.mime, 'data-file-name': node.attrs.fileName, alt: node.attrs.alt ?? node.attrs.caption ?? node.attrs.fileName ?? '' },
        node.attrs.src ? { src: node.attrs.src } : {},
        node.attrs.align ? { 'data-align': node.attrs.align } : {},
        { width: HTMLAttributes.width, height: HTMLAttributes.height },
      ),
    ] as const;
    return node.attrs.caption ? ['figure', { 'data-sn-image': '', ...(node.attrs.align ? { 'data-align': node.attrs.align } : {}) }, img, ['figcaption', String(node.attrs.caption)]] : img;
  },
  addNodeView() {
    return ReactNodeViewRenderer(ImageView);
  },
});

export const AttachmentNode = Node.create<FileNodeOptions>({
  name: ATTACHMENT_NODE,
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  addOptions: () => ({ source: null, onError: () => {}, ai: false }),
  addAttributes: () => ATTRS,
  parseHTML: () => [
    {
      tag: 'div[data-attachment]',
      getAttrs: (el) => {
        const e = el as HTMLElement;
        const hash = e.getAttribute('data-hash');
        if (!hash || !/^[0-9a-f]{32}$/.test(hash)) return false;
        return { hash, mime: e.getAttribute('data-mime'), fileName: e.getAttribute('data-file-name'), size: Number(e.getAttribute('data-size')) || null };
      },
    },
  ],
  renderHTML: ({ node }) => [
    'div',
    { 'data-attachment': '', 'data-hash': node.attrs.hash, 'data-mime': node.attrs.mime, 'data-file-name': node.attrs.fileName, 'data-size': node.attrs.size },
    node.attrs.fileName ?? '파일',
  ],
  addNodeView() {
    return ReactNodeViewRenderer(AttachmentView);
  },
});

async function imageSize(data: ArrayBuffer, mime: string): Promise<{ width: number; height: number } | null> {
  try {
    const bmp = await createImageBitmap(new Blob([data], { type: mime }));
    const r = { width: bmp.width, height: bmp.height };
    bmp.close();
    return r;
  } catch {
    // SVG 등 createImageBitmap이 못 읽는 형식
    return new Promise((resolve) => {
      const url = URL.createObjectURL(new Blob([data], { type: mime }));
      const img = new Image();
      img.onload = () => {
        resolve(img.naturalWidth ? { width: img.naturalWidth, height: img.naturalHeight } : null);
        URL.revokeObjectURL(url);
      };
      img.onerror = () => {
        resolve(null);
        URL.revokeObjectURL(url);
      };
      img.src = url;
    });
  }
}

/** 파일들을 저장하고 본문(pos, 없으면 커서 위치)에 넣는다. 넣은 개수를 돌려준다. */
export async function insertFiles(editor: Editor, files: File[], source: FileSource | null, onError: (m: string) => void, pos?: number): Promise<number> {
  if (!source?.add) {
    onError('여기에는 파일을 넣을 수 없습니다.');
    return 0;
  }
  const nodes: { type: string; attrs: Record<string, unknown> }[] = [];
  for (const f of files) {
    const tooBig = checkFileSize(f.size);
    if (tooBig) {
      onError(`${f.name}: ${tooBig}`);
      continue;
    }
    try {
      let data = await f.arrayBuffer();
      let fileName = cleanFileName(f.name);
      let mime = guessMime(fileName, f.type);
      // 일기: 사진의 촬영 시각·GPS (HEIC를 JPEG로 바꾸면 사라지므로 먼저 읽는다)
      const meta = /^image\//.test(mime) ? readPhotoMeta(data) : null;
      // 아이폰 사진(HEIC)은 대부분 브라우저가 못 그려서 JPEG로 바꿔 넣는다
      if (/^image\/hei[cf]/.test(mime)) {
        const { heicToJpeg } = await import('./heic');
        const jpg = await heicToJpeg(data);
        if (jpg) { data = jpg; mime = 'image/jpeg'; fileName = fileName.replace(/\.hei[cf]$/i, '') + '.jpg'; }
      }
      const hash = await source.add(data, mime);
      if (meta) rememberPhotoMeta(hash, meta);
      if (isImageMime(mime)) {
        const dim = await imageSize(data, mime);
        nodes.push({ type: IMAGE_NODE, attrs: { hash, mime, size: data.byteLength, fileName, width: dim?.width ?? null, height: dim?.height ?? null } });
      } else {
        nodes.push({ type: ATTACHMENT_NODE, attrs: { hash, mime, size: data.byteLength, fileName } });
      }
    } catch (e) {
      onError(`${f.name}을(를) 넣지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (!nodes.length || editor.isDestroyed) return 0;
  const chain = editor.chain().focus();
  if (pos != null) chain.insertContentAt(pos, nodes);
  else chain.insertContent(nodes);
  chain.run();
  return nodes.length;
}

/** 파일 붙여넣기·끌어 놓기 */
export const FileDrop = Extension.create<FileNodeOptions>({
  name: 'fileDrop',
  addOptions: () => ({ source: null, onError: () => {}, ai: false }),
  addProseMirrorPlugins() {
    const { editor } = this;
    const opts = this.options;
    return [
      new Plugin({
        key: new PluginKey('fileDrop'),
        props: {
          handlePaste: (_view, event) => {
            const files = [...(event.clipboardData?.files ?? [])];
            if (!files.length || !editor.isEditable) return false;
            void insertFiles(editor, files, opts.source, opts.onError);
            return true;
          },
          handleDrop: (view, event, _slice, moved) => {
            if (moved || !editor.isEditable) return false;
            const files = [...((event as DragEvent).dataTransfer?.files ?? [])];
            if (!files.length) return false;
            const at = view.posAtCoords({ left: (event as DragEvent).clientX, top: (event as DragEvent).clientY });
            event.preventDefault();
            void insertFiles(editor, files, opts.source, opts.onError, at?.pos);
            return true;
          },
        },
      }),
    ];
  },
});
