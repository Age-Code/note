/**
 * 웹 클리퍼: 열린 페이지(DOM) → 에디터 문서. 확장의 content script 안에서 돈다(테스트는 jsdom).
 * - 본문만: Mozilla Readability로 광고·메뉴를 걷어 낸 글
 * - 전체 페이지: body 전체 (enmlToDoc 허용 목록 밖의 요소·스크립트는 버려진다)
 * - 선택 영역: 고른 부분의 HTML
 * - 북마크: 제목·설명·대표 이미지(og:*)
 * 이미지 주소는 절대 주소로 바꿔 두고(지연 로딩 data-src 포함), 실제 내려받기는 확장 배경 스크립트가 한다.
 */
import { Readability } from '@mozilla/readability';
import { enmlToDoc, type PMNode } from './enex';
import { bookmarkDoc, type ClipMode, type PageClip } from './clip';
import { GENERIC_BODY, ZW, cleanTitle, liftBlocks, pickBody, ruleFor, tidyForNote } from './clipSites';

const LAZY_ATTRS = ['data-src', 'data-original', 'data-lazy-src', 'data-url'];

function abs(raw: string | null, base: string): string | null {
  if (!raw) return null;
  try {
    return new URL(raw.trim(), base).href;
  } catch {
    return null;
  }
}

/** srcset에서 가장 큰 후보 */
function bestFromSrcset(srcset: string, base: string): string | null {
  let best: { url: string; w: number } | null = null;
  for (const part of srcset.split(',')) {
    const [u, d] = part.trim().split(/\s+/);
    const w = d ? parseFloat(d) || 1 : 1;
    const url = abs(u, base);
    if (url && (!best || w > best.w)) best = { url, w };
  }
  return best?.url ?? null;
}

/** 이미지·링크 주소를 절대 주소로 (복제본에만 한다) */
export function absolutize(root: ParentNode, base: string) {
  for (const img of Array.from(root.querySelectorAll('img'))) {
    let src = img.getAttribute('src');
    // 지연 로딩: src는 흐린 작은 그림(네이버 블로그 ?type=w80_blur)이거나 빈 그림이라 data-*가 진짜 주소다
    const lazy = LAZY_ATTRS.map((a) => img.getAttribute(a)).find((v) => v && v.trim() && !v.startsWith('data:'));
    if (lazy) src = lazy;
    if (!src || src.startsWith('data:')) {
      const set = img.getAttribute('srcset') ?? img.getAttribute('data-srcset');
      if (set) src = bestFromSrcset(set, base);
    }
    const a = abs(src, base);
    if (a && /^https?:/i.test(a)) img.setAttribute('src', a);
    else img.remove();
  }
  for (const a of Array.from(root.querySelectorAll('a[href]'))) {
    const href = abs(a.getAttribute('href'), base);
    if (href) a.setAttribute('href', href);
  }
}

const meta = (doc: Document, ...names: string[]) => {
  for (const n of names) {
    const v = doc.querySelector(`meta[property="${n}"], meta[name="${n}"]`)?.getAttribute('content')?.trim();
    if (v) return v;
  }
  return '';
};

function titleOf(doc: Document): string {
  return cleanTitle(meta(doc, 'og:title', 'twitter:title') || doc.title || '', meta(doc, 'og:site_name'));
}

function fromHtml(html: string): PMNode {
  return enmlToDoc(html);
}

const plain = (n: PMNode): string => (n.text ?? '') + (n.content ?? []).map(plain).join('');
const norm = (s: string) => s.replace(ZW, '').replace(/[\s"'“”‘’]+/g, '').toLowerCase();
const isBlank = (n: PMNode) => n.type === 'paragraph' && !(n.content ?? []).some((c) => c.type !== 'text' && c.type !== 'hardBreak') && !plain(n).replace(ZW, '').trim();

/** 문단 안의 줄바꿈 두 번(<br><br>, 뉴스 본문에 흔함)은 문단 나누기로, 문단 앞뒤 줄바꿈은 지운다 */
function splitBreaks(p: PMNode): PMNode[] {
  if (p.type !== 'paragraph' || !p.content?.some((c) => c.type === 'hardBreak')) return [p];
  const parts: PMNode[][] = [[]];
  const c = p.content;
  for (let i = 0; i < c.length; i++) {
    if (c[i].type === 'hardBreak' && c[i + 1]?.type === 'hardBreak') {
      while (c[i + 1]?.type === 'hardBreak' || (c[i + 1]?.type === 'text' && !c[i + 1].text!.trim())) i++;
      parts.push([]);
      continue;
    }
    parts[parts.length - 1].push(c[i]);
  }
  return parts
    .map((nodes) => {
      while (nodes[0]?.type === 'hardBreak') nodes.shift();
      while (nodes[nodes.length - 1]?.type === 'hardBreak') nodes.pop();
      return (nodes.length ? { ...p, content: nodes } : { type: 'paragraph', ...(p.attrs ? { attrs: p.attrs } : {}) }) as PMNode;
    })
    .filter((x, _i, a) => a.length === 1 || x.content?.length);
}

/**
 * 노트 본문 다듬기: 빈 줄은 한 줄까지만(앞뒤 빈 줄은 지움), 줄바꿈 두 번은 문단 나누기,
 * 맨 앞(4덩어리 안)에 노트 제목과 같은 제목 줄이 또 있으면 지운다.
 */
export function polishDoc(doc: PMNode, title: string): PMNode {
  const out: PMNode[] = [];
  for (const b of (doc.content ?? []).flatMap(splitBreaks)) {
    if (isBlank(b) && (!out.length || isBlank(out[out.length - 1]))) continue;
    out.push(b);
  }
  while (out.length && isBlank(out[out.length - 1])) out.pop();
  const t = norm(title);
  if (t) {
    const i = out.slice(0, 4).findIndex((b) => (b.type === 'heading' || b.type === 'paragraph') && norm(plain(b)) === t);
    if (i >= 0) {
      out.splice(i, 1);
      while (out.length && isBlank(out[0])) out.shift();
    }
  }
  return { ...doc, content: out.length ? out : [{ type: 'paragraph' }] };
}

/** 네이버 블로그는 글이 페이지 안의 창(iframe#mainFrame, 같은 사이트)에 들어 있다 → 그 문서를 읽는다 */
function innerDoc(doc: Document): Document {
  const f = doc.querySelector<HTMLIFrameElement>('iframe#mainFrame, iframe[name="mainFrame"]');
  try {
    const d = f?.contentDocument;
    if (d?.body && (d.body.textContent ?? '').trim()) return d;
  } catch {
    /* 다른 사이트의 창은 읽을 수 없다 */
  }
  return doc;
}

const textOf = (doc: Document, sels: string[] = []) => {
  for (const s of sels) {
    const t = doc.querySelector(s)?.textContent?.replace(ZW, '').replace(/\s+/g, ' ').trim();
    if (t) return t;
  }
  return '';
};

/** 본문만: 아는 사이트는 본문 상자 그대로, 모르면 흔한 기사 상자, 그것도 없으면 Readability */
function extractArticle(top: Document): (PageClip & { fellBack?: boolean }) | null {
  const url = top.location?.href || top.URL;
  const doc = innerDoc(top);
  const base = doc.baseURI || url;
  let host = '';
  try {
    host = new URL(doc.location?.href || doc.URL || url).hostname;
  } catch {
    /* about:blank 등 */
  }
  const rule = ruleFor(host);
  const site = meta(doc, 'og:site_name') || meta(top, 'og:site_name');
  const metaTitle = titleOf(doc) || titleOf(top);
  const title = cleanTitle(textOf(doc, rule?.title) || metaTitle, site);

  const clone = doc.cloneNode(true) as Document;
  absolutize(clone, base);
  const box = rule ? pickBody(clone, rule.body) : pickBody(clone, GENERIC_BODY, 200);
  if (box) {
    rule?.prep?.(box, clone);
    tidyForNote(box, clone, rule?.junk);
    const d = polishDoc(fromHtml(box.innerHTML), title);
    if (plain(d).trim() || d.content!.some((b) => b.type !== 'paragraph')) return { title, url, doc: d };
  }

  const art = new Readability(clone, { charThreshold: 300 }).parse();
  if (art?.content && (art.textContent ?? '').trim().length > 80) {
    const t = cleanTitle(title || art.title || '', site);
    const holder = clone.createElement('div');
    holder.innerHTML = art.content;
    tidyForNote(holder, clone);
    return { title: t, url, doc: polishDoc(fromHtml(holder.innerHTML), t) };
  }
  return null;
}

/** 고른 부분의 HTML (content script에서 window.getSelection으로) */
export function selectionHtml(sel: Selection | null, base: string): string {
  if (!sel || sel.isCollapsed || !sel.rangeCount) return '';
  const box = document.createElement('div');
  for (let i = 0; i < sel.rangeCount; i++) box.appendChild(sel.getRangeAt(i).cloneContents());
  absolutize(box, base);
  return box.innerHTML;
}

/**
 * 페이지 → 노트 문서. selection은 '선택 영역'일 때 selectionHtml()의 결과.
 * 본문을 못 찾으면(짧은 페이지) 전체 페이지로 넘어간다.
 */
const escHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/**
 * 메일 (Gmail에서 연 대화): 제목, 메일마다 보낸 사람·날짜·본문. 접힌 메일은 첫머리만 보인다.
 * Gmail 화면 구조(class 이름)에 기대므로, 못 찾으면 null → 본문만으로 저장한다.
 */
export function extractEmail(doc: Document): PageClip | null {
  const url = doc.location?.href || doc.URL;
  const subject = doc.querySelector('h2.hP')?.textContent?.trim();
  const msgs = [...doc.querySelectorAll('div.adn')];
  if (!subject || !msgs.length) return null;
  const parts: string[] = [];
  for (const m of msgs) {
    const from = m.querySelector('.gD');
    const who = [from?.getAttribute('name') ?? from?.textContent ?? '', from?.getAttribute('email') ? `<${from.getAttribute('email')}>` : ''].join(' ').trim();
    const when = m.querySelector('.g3')?.getAttribute('title') ?? m.querySelector('.g3')?.textContent ?? '';
    const body = m.querySelector('.a3s') as HTMLElement | null;
    const clone = body ? (body.cloneNode(true) as HTMLElement) : null;
    if (clone) {
      clone.querySelectorAll('.gmail_quote, .adL, script, style').forEach((e) => e.remove());
      absolutize(clone, doc.baseURI || url);
    }
    parts.push(`<p><b>${escHtml(who || '보낸 사람')}</b>${when ? ` · ${escHtml(when)}` : ''}</p>${clone?.innerHTML ?? ''}<hr/>`);
  }
  return { title: subject.replace(/\s+/g, ' '), url, doc: fromHtml(parts.join('')) };
}

export function extractPage(doc: Document, mode: Exclude<ClipMode, 'screenshot' | 'pdf'>, selection = ''): PageClip & { fellBack?: boolean } {
  const url = doc.location?.href || doc.URL;
  const base = doc.baseURI || url;
  const title = titleOf(doc);

  if (mode === 'bookmark') {
    const image = abs(meta(doc, 'og:image', 'twitter:image'), base) ?? undefined;
    return { title, url, doc: bookmarkDoc({ url, title, description: meta(doc, 'og:description', 'description', 'twitter:description'), image, siteName: meta(doc, 'og:site_name') }) };
  }

  if (mode === 'email') {
    const mail = extractEmail(doc);
    if (mail) return mail;
    return { ...extractPage(doc, 'article'), fellBack: true };
  }

  if (mode === 'selection') {
    if (selection.trim()) return { title, url, doc: fromHtml(selection) };
    return { ...extractPage(doc, 'article'), fellBack: true };
  }

  if (mode === 'article') {
    const art = extractArticle(doc);
    if (art) return art;
  }

  // 전체 페이지 (본문을 못 찾았을 때도): 메뉴까지 그대로, 사진만 빠지지 않게
  const inner = innerDoc(doc);
  const clone = inner.cloneNode(true) as Document;
  absolutize(clone, inner.baseURI || base);
  if (clone.body) liftBlocks(clone.body, clone);
  return { title, url, doc: polishDoc(fromHtml(clone.body?.innerHTML ?? ''), ''), ...(mode === 'article' ? { fellBack: true } : {}) };
}
