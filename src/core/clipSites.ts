/**
 * 웹 클리퍼 '본문만'을 블로그·뉴스 모양 그대로 노트에 담기 위한 규칙.
 * - 사이트별 규칙(네이버 블로그·뉴스, 다음 뉴스, 티스토리, 벨로그, 브런치): 본문 상자와 제목 위치를 알고 있어 Readability 없이 그대로 옮긴다.
 *   (Readability는 정렬·글자 크기·소제목 같은 꾸밈을 지우고, 사진을 빼먹기도 한다)
 * - 그 밖의 사이트: 흔한 기사 본문 상자(itemprop=articleBody 등)를 먼저 찾고, 없으면 Readability.
 * - tidyForNote: 노트로 옮기기 전에 광고·공유 단추·관련 글을 걷고, 인라인 안의 사진을 꺼내고,
 *   배치용 표를 풀고, 링크 카드·동영상을 링크 한 줄로 바꾼다 (노트에 테두리·카드가 생기지 않게).
 * 사이트 화면 구조(class 이름)에 기대므로 바뀌면 못 찾을 수 있다 → 그때는 일반 규칙으로 넘어간다.
 */

export interface SiteRule {
  name: string;
  host: RegExp;
  /** 본문 상자 후보 (앞에서부터) */
  body: string[];
  /** 제목 후보 (앞에서부터, 없으면 og:title) */
  title?: string[];
  /** 본문 상자 안에서 더 걷어 낼 것 */
  junk?: string[];
  /** 사이트 고유 꾸밈 → 일반 HTML (복제본에만) */
  prep?: (root: Element, doc: Document) => void;
}

const NAVER_FS = /(?:^|\s)se-fs-fs(\d{2})(?:\s|$)/;

/** 네이버 스마트에디터: 소제목·정렬·글자 크기·링크 카드·동영상 → 일반 HTML */
function prepNaverBlog(root: Element, doc: Document) {
  root.querySelectorAll('.se-sectionTitle .se-module-text, .se_sectionTitle .se_textarea').forEach((m) => {
    const h = doc.createElement('h2');
    h.innerHTML = Array.from(m.querySelectorAll('p')).map((p) => p.innerHTML).join('<br>') || m.innerHTML;
    m.replaceWith(h);
  });
  root.querySelectorAll('p.se-text-paragraph').forEach((p) => {
    const align = /se-text-paragraph-align-(center|right|justify)/.exec(p.className)?.[1];
    if (align) (p as HTMLElement).style.textAlign = align;
  });
  root.querySelectorAll('[class*="se-fs-fs"]').forEach((s) => {
    const size = Number(NAVER_FS.exec(s.className)?.[1]);
    if (size && size !== 15 && size !== 16) (s as HTMLElement).style.fontSize = `${size}px`;
  });
  root.querySelectorAll('.se-oglink, .se_oglink').forEach((c) => {
    const a = c.querySelector('a[href]');
    const t = c.querySelector('.se-oglink-title, .se_og_tit')?.textContent?.trim();
    c.replaceWith(linkLine(doc, a?.getAttribute('href'), t));
  });
  root.querySelectorAll('.se-oembed, .se_oembed').forEach((c) => {
    c.replaceWith(linkLine(doc, c.querySelector('iframe')?.getAttribute('src'), '▶ 동영상'));
  });
  root.querySelectorAll('.se-video, .se_video').forEach((c) => c.replaceWith(videoHere(doc)));
  // 지도·글감·파일 같은 카드는 제목 한 줄로
  root.querySelectorAll('.se-placesMap, .se-map, .se-material, .se-file').forEach((c) => {
    const a = c.querySelector('a[href]');
    const t = c.querySelector('.se-map-title, .se-material-title, .se-file-name, strong')?.textContent?.trim();
    c.replaceWith(linkLine(doc, a?.getAttribute('href'), t));
  });
}

function prepNaverNews(root: Element, doc: Document) {
  // 사진 설명을 따로 한 줄로 (본문 글과 붙지 않게)
  root.querySelectorAll('em.img_desc, .img_desc').forEach((e) => {
    const p = doc.createElement('p');
    p.innerHTML = e.innerHTML;
    p.style.textAlign = 'center';
    e.replaceWith(p);
  });
  root.querySelectorAll('strong.media_end_summary').forEach((e) => {
    const p = doc.createElement('p');
    p.innerHTML = `<b>${e.innerHTML}</b>`;
    e.replaceWith(p);
  });
  root.querySelectorAll('.vod_player_wrap, ._VOD_PLAYER_WRAP, .end_video').forEach((c) => c.replaceWith(videoHere(doc)));
}

function prepTistory(root: Element, doc: Document) {
  root.querySelectorAll('figure[data-ke-type="opengraph"]').forEach((f) => {
    const a = f.querySelector('a[href]');
    const t = f.getAttribute('data-og-title') || f.querySelector('.og-title')?.textContent?.trim();
    f.replaceWith(linkLine(doc, f.getAttribute('data-og-url') || a?.getAttribute('href'), t));
  });
  root.querySelectorAll('figure[data-ke-type="video"], figure.video-wrap').forEach((f) => {
    const src = f.querySelector('iframe')?.getAttribute('src');
    f.replaceWith(src ? linkLine(doc, src, '▶ 동영상') : videoHere(doc));
  });
  root.querySelectorAll('[data-ke-style]').forEach((e) => e.removeAttribute('data-ke-style'));
}

export const SITE_RULES: SiteRule[] = [
  {
    name: '네이버 블로그',
    host: /(^|\.)blog\.naver\.com$/,
    body: ['.se-main-container', '.se_component_wrap.sect_dsc', '#postViewArea', '.post_ct', '#viewTypeSelector'],
    title: ['.se-title-text', '.se_title .se_textarea', '.pcol1.itemSubjectBoldfont', '.htitle .pcol1', '.tit_h3'],
    junk: ['.se-documentTitle', '.se-sticker-placeholder'],
    prep: prepNaverBlog,
  },
  {
    name: '네이버 포스트',
    host: /(^|\.)post\.naver\.com$/,
    body: ['.se_component_wrap.sect_dsc', '.se-main-container', '#cont'],
    title: ['.se_title .se_textarea', '.se-title-text', 'h3.se_textarea'],
    prep: prepNaverBlog,
  },
  {
    name: '네이버 뉴스',
    host: /(^|\.)(n\.)?news\.naver\.com$|(^|\.)(m\.)?(entertain|sports)\.naver\.com$/,
    body: ['#dic_area', '#newsct_article', '#articeBody', '#articleBodyContents', '#newsEndContents', '._article_content'],
    title: ['#title_area', '.media_end_head_headline', 'h2.end_tit', '.news_headline .title', '#articleTitle', '.NewsEndMain_article_title__kqEzS'],
    junk: ['.media_end_correction', '.reporter_area', '.byline', '.source', '.copyright', '.promotion', '.end_ad', '.vod_area .ad'],
    prep: prepNaverNews,
  },
  {
    name: '다음 뉴스',
    host: /(^|\.)v\.daum\.net$|(^|\.)news\.v\.daum\.net$/,
    body: ['.article_view section', '.article_view', '#harmonyContainer'],
    title: ['.tit_view', 'h3.tit_view'],
    junk: ['.link_figure .ico_zoom', '.txt_copyright'],
  },
  {
    name: '티스토리',
    host: /(^|\.)tistory\.com$/,
    body: ['.tt_article_useless_p_margin', '.contents_style', '#article-view', '.article-view', '.entry-content', '.article_cont', '.area_view'],
    title: ['.title-article', '.hgroup h1', '.title_post', '.tit_post', 'h1.title'],
    junk: ['.another_category', '.container_postbtn', '.revenue_unit_wrap', '[id^="kakao_ad"]', '.adsbygoogle'],
    prep: prepTistory,
  },
  {
    name: '벨로그',
    host: /(^|\.)velog\.io$/,
    body: ['.atom-one', '[class*="markdown-render"]'],
    title: ['.head-wrapper h1', 'h1'],
  },
  {
    name: '브런치',
    host: /(^|\.)brunch\.co\.kr$/,
    body: ['.wrap_body', '.wrap_body_frame'],
    title: ['.cover_title', 'h1.cover_title'],
    junk: ['.wrap_body_info'],
  },
];

/** 사이트를 모를 때 기사 본문으로 흔히 쓰는 상자 (글이 충분히 길 때만 쓴다) */
export const GENERIC_BODY = [
  '[itemprop="articleBody"]',
  '#articleBody', '#article_body', '#articleBodyContents', '#article-view-content-div', '#articletxt', '#news_body_area', '#newsContent',
  '.article_body', '.article-body', '.articleBody', '.article_txt', '.news_body', '.story-news', '.article-content', '.post-content', '.entry-content',
];

/** 걷어 낼 것: 광고·공유·관련 글·댓글·구독 등 (class·id 이름에 이런 낱말이 따로 들어간 짧은 덩어리) */
const JUNK_WORD = /(^|[\s_-])(ads?|advert\w*|banner|share|sharing|sns|social|related|recommend\w*|comments?|reply|subscribe|subscription|newsletter|promo\w*|sponsor\w*|popular|ranking|most-?read|tags?|breadcrumbs?|toolbar|sidebar|widget|outbrain|taboola|dable)([\s_-]|\d|$)/i;
const JUNK_TAGS = 'script, style, noscript, template, button, form, input, select, textarea, nav, aside, iframe, object, embed, svg, canvas, link, meta';

export const ZW = /[​-‍﻿]/g;
const textLen = (e: Element) => (e.textContent ?? '').replace(ZW, '').replace(/\s+/g, '').length;

function linkLine(doc: Document, href: string | null | undefined, text: string | null | undefined): Element {
  const p = doc.createElement('p');
  const url = (href ?? '').trim().replace(/^\/\//, 'https://');
  if (/^https?:\/\//i.test(url)) {
    const a = doc.createElement('a');
    a.href = url;
    a.textContent = text?.trim() || url;
    p.appendChild(a);
  } else if (text?.trim()) p.textContent = text.trim();
  return p;
}

function videoHere(doc: Document): Element {
  const p = doc.createElement('p');
  const a = doc.createElement('a');
  a.href = doc.location?.href || doc.URL;
  a.textContent = '▶ 동영상 (원본에서 보기)';
  p.appendChild(a);
  return p;
}

const INLINE_OK = new Set(['a', 'span', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'ins', 'mark', 'font', 'small', 'big', 'sup', 'sub', 'code', 'label', 'abbr', 'cite', 'q', 'time', 'picture']);
const BLOCKISH = 'p, div, h1, h2, h3, h4, h5, h6, ul, ol, li, blockquote, pre, table, figure, section, article, header, footer, hr, dl';

/** 인라인 요소 안에 사진·문단이 있으면 그 인라인을 div로 바꾼다 (그대로 두면 노트로 옮길 때 사진이 빠진다) */
export function liftBlocks(root: Element, doc: Document) {
  const toDiv = (e: Element) => {
    const d = doc.createElement('div');
    const st = e.getAttribute('style');
    if (st) d.setAttribute('style', st);
    while (e.firstChild) d.appendChild(e.firstChild);
    e.replaceWith(d);
    return d;
  };
  for (const inner of Array.from(root.querySelectorAll(`img, ${BLOCKISH}`))) {
    let p = inner.parentElement;
    while (p && p !== root) {
      const next = p.parentElement;
      if (INLINE_OK.has(p.tagName.toLowerCase())) toDiv(p);
      p = next;
    }
  }
}

/** 배치용 표(칸이 한 줄이거나, 사진만 든 표) → 표를 풀어 내용만 */
function unwrapLayoutTables(root: Element, doc: Document) {
  for (const t of Array.from(root.querySelectorAll('table')).reverse()) {
    const rows = Array.from(t.querySelectorAll(':scope > tr, :scope > tbody > tr, :scope > thead > tr, :scope > tfoot > tr'));
    const cells = rows.map((r) => Array.from(r.children).filter((c) => /^(td|th)$/i.test(c.tagName)));
    const oneCol = cells.every((c) => c.length <= 1);
    const allCells = cells.flat();
    const onlyImages = allCells.length > 0 && allCells.every((c) => textLen(c) === 0);
    const nested = !!t.querySelector('table');
    if (!(oneCol || onlyImages || nested)) continue;
    const box = doc.createElement('div');
    for (const c of allCells) {
      const d = doc.createElement('div');
      while (c.firstChild) d.appendChild(c.firstChild);
      box.appendChild(d);
    }
    t.replaceWith(box);
  }
}

/** figure·figcaption·picture → 사진과 설명 한 줄 */
function simplifyFigures(root: Element, doc: Document) {
  root.querySelectorAll('picture source').forEach((s) => s.remove());
  root.querySelectorAll('figcaption').forEach((c) => {
    const p = doc.createElement('p');
    p.innerHTML = c.innerHTML;
    c.replaceWith(p);
  });
}

/** 노트로 옮기기 전 정리 (복제본에만) */
export function tidyForNote(root: Element, doc: Document, extraJunk: string[] = []) {
  for (const sel of extraJunk) root.querySelectorAll(sel).forEach((e) => e.remove());
  // 유튜브 같은 동영상 창은 링크 한 줄로
  root.querySelectorAll('iframe[src]').forEach((f) => {
    const src = f.getAttribute('src') ?? '';
    if (/youtube(-nocookie)?\.com\/embed|player\.vimeo\.com|tv\.naver\.com|tv\.kakao\.com|play-tv\.kakao\.com/i.test(src)) f.replaceWith(linkLine(doc, src.replace(/^\/\//, 'https://').replace('/embed/', '/watch?v=').replace(/watch\?v=([^?&]+)\?/, 'watch?v=$1&'), '▶ 동영상'));
  });
  root.querySelectorAll(JUNK_TAGS).forEach((e) => e.remove());
  root.querySelectorAll('[hidden], [aria-hidden="true"]:not(img)').forEach((e) => {
    if (!e.querySelector('img')) e.remove();
  });
  for (const e of Array.from(root.querySelectorAll('[class], [id]'))) {
    if (!e.isConnected || e === root) continue;
    const name = `${typeof e.className === 'string' ? e.className : ''} ${e.id}`;
    if (JUNK_WORD.test(name) && textLen(e) < 400 && !/^(h[1-6]|p|li|figure|img|pre|code|blockquote|table)$/i.test(e.tagName)) e.remove();
  }
  simplifyFigures(root, doc);
  unwrapLayoutTables(root, doc);
  liftBlocks(root, doc);
}

/** 쓸 만한 본문 상자 (글이 충분하거나 사진이 있으면) */
export function pickBody(doc: Document, sels: string[], minText = 0): Element | null {
  for (const s of sels) {
    let el: Element | null = null;
    try {
      el = doc.querySelector(s);
    } catch {
      continue;
    }
    if (el && (textLen(el) >= minText || el.querySelector('img')) && textLen(el) + el.querySelectorAll('img').length > 0) return el;
  }
  return null;
}

export function ruleFor(host: string): SiteRule | null {
  return SITE_RULES.find((r) => r.host.test(host)) ?? null;
}

/** 제목 꼬리 떼기: '글 제목 : 네이버 블로그', '기사 - 신문사', '글 | 블로그 이름' */
const KNOWN_TAILS = ['네이버 블로그', '네이버 포스트', '네이버 뉴스', '다음 뉴스', '브런치스토리', '브런치', '티스토리', 'Tistory', 'velog', 'Medium'];
export function cleanTitle(raw: string, siteName = ''): string {
  let t = raw.replace(ZW, '').replace(/\s+/g, ' ').trim();
  const names = [...KNOWN_TAILS, ...siteName.split(/\s*[|:·-]\s*/).filter((s) => s.length >= 2), siteName].filter(Boolean);
  for (let i = 0; i < 2; i++) {
    const m = /^(.+?)\s+(?:[|:·–—-]|::)\s+([^|:·–—-]{1,40})$/.exec(t);
    if (!m) break;
    const tail = m[2].trim();
    if (names.some((n) => n.toLowerCase() === tail.toLowerCase() || tail.toLowerCase().includes(n.toLowerCase()))) t = m[1].trim();
    else break;
  }
  return t;
}
