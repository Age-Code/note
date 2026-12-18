// @vitest-environment jsdom
// 웹 클리퍼 '본문만'이 블로그·뉴스 모양 그대로 노트가 되는지 (시험 페이지는 실제 사이트 구조를 본떠 만든 것)
import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { buildClipNote, bookmarkDoc, startsWithSource } from './clip';
import { extractPage } from './clipPage';
import { cleanTitle } from './clipSites';
import type { PMNode } from './enex';

const fixture = (name: string, url: string) => new JSDOM(readFileSync(`src/core/__fixtures__/clip/${name}`, 'utf8'), { url }).window.document;
const all = (d: PMNode): PMNode[] => [d, ...(d.content ?? []).flatMap(all)];
const text = (d: PMNode): string => (d.text ?? '') + (d.content ?? []).map(text).join(d.type === 'doc' ? '\n' : '');
const of = (d: PMNode, type: string) => all(d).filter((n) => n.type === type);
const links = (d: PMNode) => all(d).flatMap((n) => (n.marks ?? []).filter((m) => m.type === 'link').map((m) => ({ text: n.text, href: m.attrs!.href })));

const NAVER_POST = 'https://blog.naver.com/PostView.naver?blogId=foodie&logNo=223100';

describe('웹 클리퍼: 블로그 모양 그대로', () => {
  it('네이버 블로그: 소제목·가운데 정렬·글자 크기·진짜 사진(흐린 미리보기 말고)·표, 카드·동영상은 링크 한 줄', () => {
    const r = extractPage(fixture('naver-blog-post.html', NAVER_POST), 'article');
    expect(r.title).toBe('제주 3박 4일 맛집 여행기');
    expect(r.fellBack).toBeFalsy();
    const t = text(r.doc);
    expect(t).not.toContain('이웃추가'); // 본문 밖 (작성자·카테고리·댓글)
    expect(t).not.toContain('공감 12');
    expect(t).not.toContain('#제주맛집');
    expect(t.split('제주 3박 4일 맛집 여행기').length).toBe(1); // 제목은 본문에 또 넣지 않음
    expect(of(r.doc, 'heading').map(text)).toEqual(['1일차 · 고기국수와 흑돼지', '2일차 · 가격 정리']);
    const imgs = of(r.doc, 'image').map((i) => i.attrs!.src as string);
    expect(imgs.slice(0, 4)).toEqual(['http://postfiles.pstatic.net/a.jpg?type=w966', 'http://postfiles.pstatic.net/b.jpg?type=w966', 'http://postfiles.pstatic.net/c.jpg?type=w773', 'http://postfiles.pstatic.net/d.jpg?type=w773']);
    expect(imgs.some((s) => s.includes('blur'))).toBe(false);
    expect(of(r.doc, 'paragraph').filter((p) => p.attrs?.textAlign === 'center').map(text)).toContain('공항에서 내리자마자 고기국수집으로 직행했어요.');
    const star = all(r.doc).find((n) => n.text === '⭐ 별점 4.5 / 5')!;
    expect(star.marks).toEqual(expect.arrayContaining([{ type: 'bold' }, { type: 'textStyle', attrs: { fontSize: '24px' } }]));
    expect(of(r.doc, 'table')).toHaveLength(1);
    expect(of(r.doc, 'bulletList')).toHaveLength(1);
    expect(of(r.doc, 'blockquote')).toHaveLength(1);
    expect(of(r.doc, 'linkCard')).toHaveLength(0);
    expect(links(r.doc)).toEqual(expect.arrayContaining([{ text: '돈사돈 : 네이버 지도', href: 'http://map.naver.com/p/entry/place/123' }, { text: '▶ 동영상 (원본에서 보기)', href: NAVER_POST }]));
    // 빈 줄은 한 줄까지만
    const blocks = r.doc.content!;
    expect(blocks.some((b, i) => i > 0 && !text(b).replace(/​/g, '').trim() && b.type === 'paragraph' && !text(blocks[i - 1]).replace(/​/g, '').trim() && blocks[i - 1].type === 'paragraph')).toBe(false);
  });

  it('네이버 블로그 주소(blog.naver.com/아이디/글번호): 페이지 안의 창(mainFrame)에 든 글을 읽는다', () => {
    const outer = fixture('naver-blog-outer.html', 'https://blog.naver.com/foodie/223100');
    const inner = fixture('naver-blog-post.html', NAVER_POST);
    Object.defineProperty(outer.querySelector('iframe#mainFrame')!, 'contentDocument', { value: inner });
    const r = extractPage(outer, 'article');
    expect(r.url).toBe('https://blog.naver.com/foodie/223100');
    expect(r.title).toBe('제주 3박 4일 맛집 여행기');
    expect(of(r.doc, 'image').length).toBeGreaterThanOrEqual(4);
    expect(text(r.doc)).toContain('안녕하세요, 먹보입니다');
    // 전체 페이지도 창 안을 읽는다
    expect(text(extractPage(outer, 'page').doc)).toContain('안녕하세요, 먹보입니다');
  });

  it('티스토리: 사진(span·figure 안)·사진 설명·코드·표, 링크 카드는 한 줄, 다른 글 목록·공감 단추는 뺀다', () => {
    const r = extractPage(fixture('tistory.html', 'https://codecat.tistory.com/41'), 'article');
    expect(r.title).toBe('리액트 상태 관리 정리 (useState부터 Zustand까지)');
    expect(of(r.doc, 'image').map((i) => i.attrs!.src)).toEqual(['http://blog.kakaocdn.net/dn/a.jpg', 'http://blog.kakaocdn.net/dn/b.jpg', 'http://blog.kakaocdn.net/dn/c.jpg']);
    expect(text(r.doc)).toContain('상태가 흐르는 방향');
    expect(of(r.doc, 'codeBlock')).toHaveLength(1);
    expect(of(r.doc, 'orderedList')).toHaveLength(1);
    expect(of(r.doc, 'table')).toHaveLength(1);
    expect(links(r.doc)).toContainEqual({ text: 'Zustand 공식 문서', href: 'https://zustand.docs.pmnd.rs/' });
    const t = text(r.doc);
    for (const junk of ['카테고리의 다른 글', '공유하기', '방명록', '댓글 쓰기', 'Designed by']) expect(t).not.toContain(junk);
  });

  it('벨로그: 소제목·코드(색 입힌 span 없이)·목록·인용·사진', () => {
    const r = extractPage(fixture('velog.html', 'https://velog.io/@dev/generics'), 'article');
    expect(r.title).toBe('TypeScript 제네릭 한 번에 이해하기');
    expect(of(r.doc, 'heading').map(text)).toEqual(['제네릭이란', '제약 조건']);
    expect(text(of(r.doc, 'codeBlock')[0])).toContain('function first<T>(xs: T[]): T {');
    expect(of(r.doc, 'image')).toHaveLength(1);
    expect(text(r.doc)).not.toContain('댓글 작성');
    expect(text(r.doc)).not.toContain('채용');
  });
});

describe('웹 클리퍼: 뉴스 모양 그대로', () => {
  it('네이버 뉴스: 기사 제목, 요약·사진·사진 설명(따로 한 줄), <br><br>은 문단으로, 저작권·추천 기사는 뺀다', () => {
    const r = extractPage(fixture('naver-news.html', 'https://n.news.naver.com/mnews/article/469/0000123456'), 'article');
    expect(r.title).toBe('올겨울 첫 한파 특보…내일 아침 서울 영하 10도');
    const paras = of(r.doc, 'paragraph').map(text);
    expect(paras).toContain('기상청은 10일 오후 9시를 기해 서울과 경기 북부 등 중부 내륙에 한파주의보를 발령했다.');
    expect(paras.find((p) => p.startsWith('10일 오후 서울'))).toBe('10일 오후 서울 광화문 네거리에서 시민들이 두꺼운 외투를 입고 걸어가고 있다. 연합뉴스');
    expect(of(r.doc, 'image')).toHaveLength(1);
    const t = text(r.doc);
    for (const junk of ['Copyright', '이 기사를 추천합니다', '많이 본 뉴스', '본문 듣기', '기사제공']) expect(t).not.toContain(junk);
  });

  it('처음 보는 신문 사이트: 제목 꼬리(- 신문사) 떼고, 광고·관련 기사·공유 단추 빼고, 사진 배치용 표는 풀기', () => {
    const r = extractPage(fixture('news-generic.html', 'https://www.mirae-econ.example/news/semis'), 'article');
    expect(r.title).toBe('반도체 수출 석 달 연속 증가');
    const t = text(r.doc);
    for (const junk of ['[광고]', '관련 기사', '많이 본 기사', '페이스북', '구독']) expect(t).not.toContain(junk);
    expect(of(r.doc, 'table')).toHaveLength(0);
    expect(of(r.doc, 'image').map((i) => i.attrs!.src)).toEqual(['https://www.mirae-econ.example/photo/a.jpg', 'https://www.mirae-econ.example/photo/b.jpg']);
    expect(t).toContain('품목별 수출 증가율 (자료: 산업통상자원부)');
    expect(of(r.doc, 'heading').map(text)).toEqual(['품목별로 보면']);
  });

  it('제목 꼬리 떼기는 사이트 이름일 때만', () => {
    expect(cleanTitle('제주 여행 : 네이버 블로그')).toBe('제주 여행');
    expect(cleanTitle('기사 제목 - 미래경제신문', '미래경제신문')).toBe('기사 제목');
    expect(cleanTitle('글 | 코딩하는 고양이', '코딩하는 고양이')).toBe('글');
    expect(cleanTitle('A - B 비교 - 내 블로그', '내 블로그')).toBe('A - B 비교');
    expect(cleanTitle('서울 - 부산 KTX 요금')).toBe('서울 - 부산 KTX 요금');
  });
});

describe('웹 클리퍼: 원본 링크는 제목 바로 밑', () => {
  const url = 'https://blog.naver.com/foodie/223100';
  const body: PMNode = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '본문' }] }] };

  it('본문 첫 줄이 원본 링크, 메모는 그 밑에 구분선과 함께', () => {
    const n = buildClipNote({ title: '글', doc: body, url, notebookGuid: 'nb', tagGuids: [], comment: '꼭 가 보기' });
    const c = (n.content as PMNode).content!;
    expect(c[0]).toEqual({ type: 'paragraph', content: [{ type: 'text', text: url, marks: [{ type: 'link', attrs: { href: url } }] }] });
    expect(c.map((b) => b.type)).toEqual(['paragraph', 'paragraph', 'horizontalRule', 'paragraph']);
    expect(text(c[1])).toBe('꼭 가 보기');
    expect(startsWithSource(n.content as PMNode, url)).toBe(true);
    expect(startsWithSource(body, url)).toBe(false);
  });

  it('한글 주소는 읽을 수 있게, 북마크처럼 이미 링크가 있으면 또 넣지 않음', () => {
    const k = 'https://ko.wikipedia.org/wiki/%EC%A0%9C%EC%A3%BC';
    const n = buildClipNote({ title: '제주', doc: body, url: k, notebookGuid: 'nb', tagGuids: [] });
    expect(text((n.content as PMNode).content![0])).toBe('https://ko.wikipedia.org/wiki/제주');
    const b = buildClipNote({ title: '', doc: bookmarkDoc({ url, title: '글' }), url, notebookGuid: 'nb', tagGuids: [] });
    expect(links(b.content as PMNode).filter((l) => l.href === url)).toHaveLength(2); // 북마크 원래 모양 그대로 (제목 링크 + 사이트 링크)
  });
});
