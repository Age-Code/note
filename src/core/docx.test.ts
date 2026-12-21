// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { buildDocx, docBlocks } from './docx';

const doc = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '첫날' }] },
    { type: 'paragraph', content: [{ type: 'text', text: '바다 ' }, { type: 'text', text: '<맑음> & 바람', marks: [{ type: 'bold' }] }, { type: 'hardBreak' }, { type: 'text', text: '둘째 줄' }] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '회' }] }, { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '광어' }] }] }] }] }] },
    { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '사진' }] }] }] },
    { type: 'image', attrs: { hash: 'a'.repeat(32), mime: 'image/jpeg', width: 2000, height: 1000, caption: '영일대' } },
    { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A' }] }] }, { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'B' }] }] }] }] },
    { type: 'paragraph' },
  ],
};

describe('docx', () => {
  it('문서 → 블록', () => {
    const b = docBlocks(doc);
    expect(b.map((x) => x.kind)).toEqual(['h2', 'p', 'item', 'item', 'item', 'image', 'p']);
    expect(b[3]).toMatchObject({ kind: 'item', level: 1, mark: '•' });
    expect(b[4]).toMatchObject({ mark: '☑' });
    expect(b[6]).toMatchObject({ runs: [{ text: 'A | B' }] });
  });

  it('Word 파일: 올바른 XML, 글·그림·제목 스타일', () => {
    const blocks = docBlocks(doc).map((x) => (x.kind === 'image' ? { ...x, data: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) } : x));
    const bytes = buildDocx('제주 여행', [{ kind: 'title', runs: [{ text: '제주 여행' }] }, ...blocks, { kind: 'pagebreak' }, { kind: 'image', hash: 'b'.repeat(32), data: new Uint8Array([1]), mime: 'image/webp' }]);
    const z = unzipSync(bytes);
    expect(Object.keys(z).sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'docProps/core.xml', 'word/_rels/document.xml.rels', 'word/document.xml', 'word/media/image1.jpeg', 'word/styles.xml']);
    const docXml = strFromU8(z['word/document.xml']);
    for (const name of Object.keys(z).filter((n) => n.endsWith('.xml') || n.endsWith('.rels'))) {
      const parsed = new DOMParser().parseFromString(strFromU8(z[name]), 'application/xml');
      expect(parsed.getElementsByTagName('parsererror').length, name).toBe(0);
    }
    expect(docXml).toContain('&lt;맑음&gt; &amp; 바람');
    expect(docXml).toContain('<w:b/>');
    expect(docXml).toContain('<w:br/>');
    expect(docXml).toContain('w:val="Heading2"');
    expect(docXml).toContain('r:embed="rIdImg1"');
    // 6인치 폭으로 줄이고 비율 유지
    expect(docXml).toContain('cx="5486400" cy="2743200"');
    expect(strFromU8(z['word/_rels/document.xml.rels'])).toContain('Target="media/image1.jpeg"');
  });
});
