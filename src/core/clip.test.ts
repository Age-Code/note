// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { bookmarkDoc, buildClipNote, imageFileName, imageSources, isMailUrl, isPdfUrl, normalizeServerUrl, pdfDoc, pdfFileName, readLimited, replaceImages, resolveTags, splitTags } from './clip';
import { extractPage } from './clipPage';
import type { PMNode } from './enex';

const page = (html: string, url = 'https://blog.example.com/posts/1') => new JSDOM(html, { url }).window.document;

const ARTICLE = `<!doctype html><html><head><title>긴 글 | 예제 블로그</title>
<meta property="og:title" content="긴 글">
<meta property="og:description" content="요약 설명">
<meta property="og:image" content="/cover.png">
<meta property="og:site_name" content="예제 블로그">
</head><body>
<nav><a href="/">홈</a> <a href="/about">소개</a></nav>
<div class="ad">광고 문구 클릭하세요</div>
<article>
  <h1>긴 글</h1>
  ${Array.from({ length: 6 }, (_, i) => `<p>${i + 1}번째 문단입니다. 웹 클리퍼는 광고와 메뉴를 빼고 본문만 남겨야 합니다. 충분히 긴 문장을 넣어 본문으로 잡히게 합니다.</p>`).join('\n')}
  <p><img src="/img/a.png" alt="그림"> <img data-src="https://cdn.example.com/b.jpg" src="data:image/gif;base64,R0lGOD"></p>
  <p><a href="/next">다음 글</a></p>
  <script>alert(1)</script>
</article>
</body></html>`;

const texts = (d: PMNode): string => (d.text ?? '') + (d.content ?? []).map(texts).join(' ');

describe('웹 클리퍼: 페이지 뽑기', () => {
  it('본문만: 메뉴·광고·스크립트를 빼고, 이미지·링크는 절대 주소', () => {
    const r = extractPage(page(ARTICLE), 'article');
    expect(r.fellBack).toBeFalsy();
    expect(r.title).toBe('긴 글');
    const t = texts(r.doc);
    expect(t).toContain('6번째 문단입니다');
    expect(t).not.toContain('광고 문구');
    expect(t).not.toContain('alert');
    expect(imageSources(r.doc)).toEqual(['https://blog.example.com/img/a.png', 'https://cdn.example.com/b.jpg']);
    expect(JSON.stringify(r.doc)).toContain('https://blog.example.com/next');
  });

  it('전체 페이지는 메뉴까지, 짧은 페이지의 본문만은 전체로 넘어감', () => {
    expect(texts(extractPage(page(ARTICLE), 'page').doc)).toContain('광고 문구');
    const short = extractPage(page('<html><head><title>짧음</title></head><body><p>한 줄</p></body></html>'), 'article');
    expect(short.fellBack).toBe(true);
    expect(texts(short.doc)).toContain('한 줄');
  });

  it('선택 영역: 고른 HTML만, 비었으면 본문으로', () => {
    const r = extractPage(page(ARTICLE), 'selection', '<p><b>고른</b> 글</p>');
    expect(texts(r.doc).replace(/\s+/g, ' ').trim()).toBe('고른 글');
    expect(extractPage(page(ARTICLE), 'selection', '').fellBack).toBe(true);
  });

  it('북마크: og 제목·설명·대표 이미지·사이트 이름', () => {
    const r = extractPage(page(ARTICLE), 'bookmark');
    expect(imageSources(r.doc)).toEqual(['https://blog.example.com/cover.png']);
    const t = texts(r.doc);
    expect(t).toContain('긴 글');
    expect(t).toContain('요약 설명');
    expect(t).toContain('예제 블로그');
  });
});

describe('웹 클리퍼: 노트 만들기', () => {
  it('이미지 주소 → 첨부(해시), 못 받은 것은 그대로', () => {
    const doc: PMNode = { type: 'doc', content: [{ type: 'image', attrs: { src: 'https://a/x.png' } }, { type: 'paragraph', content: [{ type: 'image', attrs: { src: 'https://a/y.png' } }] }] };
    const out = replaceImages(doc, new Map([['https://a/x.png', { hash: 'a'.repeat(32), mime: 'image/png', size: 10, fileName: 'x.png' }]]));
    expect(out.content![0].attrs).toMatchObject({ hash: 'a'.repeat(32), mime: 'image/png' });
    expect(imageSources(out)).toEqual(['https://a/y.png']);
  });

  it('노트: 출처·메모·요약, 제목이 없으면 사이트 이름', () => {
    const n = buildClipNote({
      title: '',
      doc: bookmarkDoc({ url: 'https://www.example.com/a', title: '예제' }),
      url: 'https://www.example.com/a',
      notebookGuid: 'nb',
      tagGuids: ['t1'],
      comment: '나중에 읽기\n중요',
      now: 1000,
    });
    expect(n.title).toBe('example.com');
    expect(n.attributes).toMatchObject({ source: 'web.clip', sourceURL: 'https://www.example.com/a' });
    expect((n.content as PMNode).content![2].type).toBe('horizontalRule');
    expect(n.contentText).toContain('나중에 읽기');
    expect(n.contentText).toContain('예제');
    expect(n).toMatchObject({ notebookGuid: 'nb', tagGuids: ['t1'], created: 1000, active: true, deleted: null });
  });

  it('태그: 있는 것은 guid, 없는 것은 새로 (대소문자·중복 무시)', () => {
    expect(resolveTags(splitTags('Web, 읽을거리, web, , 새태그'), [{ guid: 'g1', name: 'web' }])).toEqual({ guids: ['g1'], create: ['읽을거리', '새태그'] });
  });

  it('서버 주소·파일 이름', () => {
    expect(normalizeServerUrl(' 192.168.0.10:8000/ ')).toBe('http://192.168.0.10:8000');
    expect(imageFileName('https://a.com/p/%EA%B7%B8%EB%A6%BC.png?x=1', 'image/png', 1)).toBe('그림.png');
    expect(imageFileName('https://a.com/img?id=3', 'image/jpeg', 2)).toBe('이미지 2.jpg');
  });
});

describe('웹 클리퍼: 메일·PDF', () => {
  const GMAIL = `<html><head><title>Gmail</title></head><body>
  <h2 class="hP">다음 주 회의 일정</h2>
  <div class="adn"><span class="gD" name="김철수" email="kim@example.com">김철수</span><span class="g3" title="2026년 12월 9일 오전 10:00">10:00</span>
    <div class="a3s"><p>화요일 3시 어때요?</p><img src="/mail/img.png"><div class="gmail_quote">예전 인용</div><script>x()</script></div></div>
  <div class="adn"><span class="gD" name="이영희" email="lee@example.com">이영희</span><div class="a3s"><p>좋아요</p></div></div>
  </body></html>`;
  it('Gmail 대화: 제목, 보낸 사람, 본문(인용·스크립트 빼고), 그림 절대 주소', () => {
    const r = extractPage(page(GMAIL, 'https://mail.google.com/mail/u/0/#inbox/abc'), 'email');
    expect(r.title).toBe('다음 주 회의 일정');
    const t = texts(r.doc);
    expect(t).toContain('김철수 <kim@example.com>');
    expect(t).toContain('화요일 3시 어때요?');
    expect(t).toContain('좋아요');
    expect(t).not.toContain('예전 인용');
    expect(imageSources(r.doc)).toEqual(['https://mail.google.com/mail/img.png']);
    expect(r.fellBack).toBeUndefined();
  });
  it('메일 화면이 아니면 본문만으로', () => {
    expect(extractPage(page(ARTICLE), 'email').fellBack).toBe(true);
  });
  it('PDF 주소·파일 이름·문서', () => {
    expect(isPdfUrl('https://a.com/files/report.PDF?x=1')).toBe(true);
    expect(isPdfUrl('https://a.com/report.pdf.html')).toBe(false);
    expect(isMailUrl('https://mail.google.com/mail/u/0/')).toBe(true);
    expect(pdfFileName('https://a.com/f/%EB%B3%B4%EA%B3%A0%EC%84%9C.pdf')).toBe('보고서.pdf');
    expect(pdfFileName('https://a.com/download?id=3')).toBe('문서.pdf');
    const d = pdfDoc({ url: 'https://a.com/r.pdf', hash: 'a'.repeat(32), size: 10, fileName: 'r.pdf' });
    expect(d.content![0].type).toBe('attachment');
  });
});

describe('readLimited (그림·PDF 받기 크기 상한)', () => {
  const stream = (chunks: number[], onCancel?: () => void) =>
    new ReadableStream<Uint8Array>({
      pull(c) {
        const n = chunks.shift();
        if (n == null) c.close();
        else c.enqueue(new Uint8Array(n));
      },
      cancel: onCancel,
    });

  it('상한 안이면 모두 읽는다', async () => {
    const got = await readLimited(new Response(stream([3, 4])), 10);
    expect(got?.byteLength).toBe(7);
  });

  it('크기를 미리 알려 주면 본문을 받지 않고 거절한다', async () => {
    let pulled = false;
    const body = new ReadableStream({ pull: () => { pulled = true; } });
    const got = await readLimited(new Response(body, { headers: { 'content-length': '11' } }), 10);
    expect(got).toBeNull();
    expect(pulled).toBe(false);
  });

  it('크기를 모르면 받다가 넘는 순간 끊는다', async () => {
    let cancelled = false;
    const chunks = [6, 6, 6, 6];
    const got = await readLimited(new Response(stream(chunks, () => { cancelled = true; })), 10);
    expect(got).toBeNull();
    expect(cancelled).toBe(true);
    expect(chunks.length).toBeGreaterThan(0); // 남은 조각은 받지 않았다
  });
});
