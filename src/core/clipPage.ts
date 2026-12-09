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
    const lazy = LAZY_ATTRS.map((a) => img.getAttribute(a)).find((v) => v && !v.startsWith('data:'));
    if ((!src || src.startsWith('data:')) && lazy) src = lazy;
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
  return (meta(doc, 'og:title', 'twitter:title') || doc.title || '').replace(/\s+/g, ' ').trim();
}

function fromHtml(html: string): PMNode {
  return enmlToDoc(html);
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

  const clone = doc.cloneNode(true) as Document;
  absolutize(clone, base);

  if (mode === 'article') {
    const art = new Readability(clone, { charThreshold: 300 }).parse();
    if (art?.content && (art.textContent ?? '').trim().length > 80) {
      return { title: (art.title || title).trim(), url, doc: fromHtml(art.content) };
    }
    // Readability가 복제본을 고치므로 다시 복제해서 전체 페이지로
    const again = doc.cloneNode(true) as Document;
    absolutize(again, base);
    return { title, url, doc: fromHtml(again.body?.innerHTML ?? ''), fellBack: true };
  }

  return { title, url, doc: fromHtml(clone.body?.innerHTML ?? '') };
}
