import { describe, expect, it } from 'vitest';
import { toMarkdown } from './markdown';

describe('Markdown 내보내기', () => {
  it('제목·서식·목록·체크리스트·인용·코드를 변환한다', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '할 일' }] },
        { type: 'paragraph', content: [{ type: 'text', text: '굵게', marks: [{ type: 'bold' }] }, { type: 'text', text: ' 와 ' }, { type: 'text', text: '링크', marks: [{ type: 'link', attrs: { href: 'https://a.b' } }] }] },
        { type: 'taskList', content: [
          { type: 'taskItem', attrs: { checked: true }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '우유' }] }] },
          { type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '빵' }] }] },
        ] },
        { type: 'orderedList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '하나' }] }] }] },
        { type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: '인용' }] }] },
        { type: 'codeBlock', content: [{ type: 'text', text: 'x = 1' }] },
      ],
    };
    expect(toMarkdown('장보기', doc)).toBe('# 장보기\n\n## 할 일\n\n**굵게** 와 [링크](https://a.b)\n\n- [x] 우유\n- [ ] 빵\n\n1. 하나\n\n> 인용\n\n```\nx = 1\n```\n');
  });
});

describe('표·첨부 Markdown', () => {
  it('표는 GFM 표로, 이미지·파일은 이름으로', () => {
    const cell = (t: string, type = 'tableCell') => ({ type, content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] });
    const doc = {
      type: 'doc',
      content: [
        { type: 'table', content: [{ type: 'tableRow', content: [cell('이름', 'tableHeader'), cell('값', 'tableHeader')] }, { type: 'tableRow', content: [cell('a|b'), cell('1')] }] },
        { type: 'image', attrs: { hash: '0'.repeat(32), fileName: '사진 1.png' } },
        { type: 'attachment', attrs: { hash: '1'.repeat(32), fileName: '계약서.pdf' } },
      ],
    };
    const md = toMarkdown('t', doc);
    expect(md).toContain('| 이름 | 값 |\n| --- | --- |\n| a\\|b | 1 |');
    expect(md).toContain('![사진 1.png](%EC%82%AC%EC%A7%84%201.png)');
    expect(md).toContain('[계약서.pdf]');
  });
});

describe('링크 카드 Markdown', () => {
  it('링크와 설명 인용으로', () => {
    const md = toMarkdown('t', { type: 'doc', content: [{ type: 'linkCard', attrs: { href: 'https://e.com', title: '제목 [1]', description: '설명' } }] });
    expect(md).toContain('[제목 1](https://e.com)');
    expect(md).toContain('> 설명');
  });
});
