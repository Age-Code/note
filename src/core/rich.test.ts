import { describe, expect, it } from 'vitest';
import { noteLinkGuids, summarize } from './content';
import { toMarkdown } from './markdown';
import { docToEnml } from './enex';

const doc = {
  type: 'doc',
  content: [
    { type: 'toc' },
    { type: 'paragraph', content: [{ type: 'text', text: '참고 ' }, { type: 'noteLink', attrs: { guid: 'g-1', title: '회의록' } }, { type: 'text', text: ' ' }, { type: 'mention', attrs: { id: 'b@example.com', label: 'b' } }] },
    { type: 'callout', attrs: { kind: 'tip' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '팁 상자' }] }] },
    { type: 'details', attrs: { open: false }, content: [
      { type: 'detailsSummary', content: [{ type: 'text', text: '접힌 제목' }] },
      { type: 'detailsContent', content: [{ type: 'paragraph', content: [{ type: 'text', text: '속 내용' }, { type: 'inlineMath', attrs: { latex: 'x^2' } }] }] },
    ] },
    { type: 'blockMath', attrs: { latex: '\\frac{a}{b}' } },
  ],
};

describe('편집기 추가 요소', () => {
  it('노트 링크를 찾는다', () => {
    expect(noteLinkGuids(doc)).toEqual(['g-1']);
    expect(noteLinkGuids({ type: 'doc' })).toEqual([]);
  });
  it('검색 글에 링크 제목·멘션·수식이 들어간다', () => {
    const t = summarize(doc).contentText;
    for (const w of ['회의록', '@b', '팁 상자', '접힌 제목', '속 내용', 'x^2', '\\frac{a}{b}']) expect(t).toContain(w);
  });
  it('Markdown으로', () => {
    const md = toMarkdown('t', doc);
    expect(md).toContain('[[회의록]]');
    expect(md).toContain('@b');
    expect(md).toContain('> 💡 팁 상자');
    expect(md).toContain('<summary>접힌 제목</summary>');
    expect(md).toContain('$x^2$');
    expect(md).toContain('$$\n\\frac{a}{b}\n$$');
  });
  it('ENML로 (글은 남기고 모르는 태그는 쓰지 않는다)', () => {
    const e = docToEnml(doc);
    expect(e).toContain('[[회의록]]');
    expect(e).toContain('<b>접힌 제목</b>');
    expect(e).toContain('속 내용');
    expect(e).toContain('\\frac{a}{b}');
    expect(e).not.toMatch(/<(toc|details|summary|callout)/);
  });
});
