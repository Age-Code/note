// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { buildEnex, bytesToBase64, base64ToBytes, docToEnml, enmlToDoc, formatEnexDate, parseEnex, parseEnexDate } from './enex';
import { md5Bytes } from './files';
import { summarize } from './content';

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5]);
const pngHash = md5Bytes(png);
const pdf = new TextEncoder().encode('%PDF-1.4 fake');
const pdfHash = md5Bytes(pdf);

const sample = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE en-export SYSTEM "http://xml.evernote.com/pub/evernote-export4.dtd">
<en-export export-date="20261201T000000Z" application="Other" version="10">
<note>
  <title>회의 &amp; 메모</title>
  <created>20261130T091500Z</created>
  <updated>20261201T101010Z</updated>
  <tag>업무</tag><tag>회의</tag>
  <note-attributes><author>me</author><source-url>https://example.com/a</source-url><reminder-time>20261205T000000Z</reminder-time></note-attributes>
  <content><![CDATA[<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE en-note SYSTEM "http://xml.evernote.com/pub/enml2.dtd">
<en-note>
  <h1>안건</h1>
  <div>첫 줄 <b>굵게</b> <a href="https://example.com">링크</a> <a href="javascript:alert(1)">나쁜 링크</a></div>
  <div><br/></div>
  <div><en-todo checked="true"/>끝낸 일</div>
  <div><en-todo/>남은 일</div>
  <ul><li><div>하나</div></li><li>둘</li></ul>
  <ul style="--en-todo:true;"><li style="--en-checked:false;"><div>새 형식 할 일</div></li></ul>
  <div style="box-sizing: border-box; -en-codeblock: true;"><div>const a = 1;</div><div>a + 1</div></div>
  <table><tr><th>이름</th><th>값</th></tr><tr><td>x</td></tr></table>
  <div><en-media hash="${pngHash}" type="image/png"/></div>
  <en-media hash="${pdfHash}" type="application/pdf"/>
  <script>alert(1)</script>
  <div onclick="x()">끝</div>
</en-note>]]></content>
  <resource><data encoding="base64">${bytesToBase64(png)}</data><mime>image/png</mime><width>640</width><height>480</height><resource-attributes><file-name>사진.png</file-name></resource-attributes></resource>
  <resource><data encoding="base64">${bytesToBase64(pdf)}</data><mime>application/pdf</mime><resource-attributes><file-name>계약서.pdf</file-name></resource-attributes></resource>
</note>
<note><title>빈 노트</title><content><![CDATA[<en-note/>]]></content></note>
</en-export>`;

describe('ENEX 날짜·base64', () => {
  it('왕복', () => {
    const t = Date.UTC(2026, 11, 6, 23, 18, 8);
    expect(formatEnexDate(t)).toBe('20261206T231808Z');
    expect(parseEnexDate('20261206T231808Z')).toBe(t);
    expect(parseEnexDate('nope')).toBeUndefined();
    const big = new Uint8Array(100_000).map((_, i) => i % 251);
    expect(base64ToBytes(bytesToBase64(big))).toEqual(big);
  });
});

describe('ENEX 가져오기', () => {
  const notes = parseEnex(sample);
  const [n, empty] = notes;

  it('제목·날짜·태그·속성·첨부', () => {
    expect(notes).toHaveLength(2);
    expect(n.title).toBe('회의 & 메모');
    expect(n.created).toBe(Date.UTC(2026, 10, 30, 9, 15, 0));
    expect(n.tags).toEqual(['업무', '회의']);
    expect(n.attributes).toMatchObject({ author: 'me', sourceURL: 'https://example.com/a', reminderTime: Date.UTC(2026, 11, 5) });
    expect(n.resources.map((r) => [r.hash, r.mime, r.fileName, r.width])).toEqual([
      [pngHash, 'image/png', '사진.png', 640],
      [pdfHash, 'application/pdf', '계약서.pdf', undefined],
    ]);
    expect(empty.content).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
  });

  it('본문을 에디터 노드로 바꾸고 위험한 것은 버린다', () => {
    const types = (n.content.content ?? []).map((b) => b.type);
    expect(types).toEqual(['heading', 'paragraph', 'paragraph', 'taskList', 'bulletList', 'taskList', 'codeBlock', 'table', 'image', 'attachment', 'paragraph']);
    const s = summarize(n.content);
    expect(s.todoTotal).toBe(3);
    expect(s.todoDone).toBe(1);
    expect(s.contentText).toContain('첫 줄 굵게 링크 나쁜 링크');
    expect(s.contentText).not.toContain('alert');
    expect(s.resources.map((r) => r.fileName)).toEqual(['사진.png', '계약서.pdf']);
    const json = JSON.stringify(n.content);
    expect(json).not.toContain('javascript:');
    expect(json).not.toContain('onclick');
    const code = n.content.content!.find((b) => b.type === 'codeBlock')!;
    expect(code.content![0].text).toBe('const a = 1;\na + 1');
    // 칸 수가 모자란 행은 빈 칸으로 채운다
    const table = n.content.content!.find((b) => b.type === 'table')!;
    expect(table.content!.map((r) => r.content!.length)).toEqual([2, 2]);
  });

  it('ENEX가 아니면 알려 준다', () => {
    expect(() => parseEnex('<html></html>')).toThrow(/ENEX/);
    expect(() => parseEnex('not xml <')).toThrow(/ENEX/);
  });
});

describe('ENEX 내보내기', () => {
  it('내보낸 것을 다시 가져오면 같은 내용', () => {
    const [n] = parseEnex(sample);
    const xml = buildEnex([{ title: n.title, created: n.created!, updated: n.updated!, tags: n.tags, attributes: n.attributes, content: n.content, resources: n.resources }]);
    expect(xml).toContain('<en-export');
    expect(xml).toContain(`<en-media hash="${pngHash}" type="image/png" width="640" height="480"/>`);
    const [back] = parseEnex(xml);
    expect(back.title).toBe(n.title);
    expect(back.tags).toEqual(n.tags);
    expect(back.created).toBe(n.created);
    expect(back.resources.map((r) => r.hash)).toEqual([pngHash, pdfHash]);
    expect(summarize(back.content).contentText).toBe(summarize(n.content).contentText);
    expect((back.content.content ?? []).map((b) => b.type)).toEqual((n.content.content ?? []).map((b) => b.type).filter(() => true));
  });

  it('없는 첨부는 글로, CDATA 끝 표시는 쪼갠다', () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a ]]> b <tag>' }] }, { type: 'image', attrs: { hash: '0'.repeat(32), fileName: '없음.png' } }] };
    const enml = docToEnml(doc);
    expect(enml).toContain('[첨부를 찾지 못함: 없음.png]');
    const xml = buildEnex([{ title: 't', created: 0, updated: 0, tags: [], attributes: {}, content: doc, resources: [] }]);
    const [back] = parseEnex(xml);
    expect(summarize(back.content).contentText).toContain('a ]]> b <tag>');
  });

  it('enmlToDoc: 문단 안 인라인 정리', () => {
    const d = enmlToDoc('<en-note><div>  a\n  <i>b</i>  </div></en-note>');
    expect(d.content).toEqual([{ type: 'paragraph', content: [{ type: 'text', text: 'a ' }, { type: 'text', text: 'b', marks: [{ type: 'italic' }] }] }]);
  });
});

describe('링크 카드', () => {
  const doc = { type: 'doc', content: [{ type: 'linkCard', attrs: { href: 'https://example.com/a', title: '예시 <제목>', description: '설명', image: '', site: 'example.com' } }] };
  it('ENML·Markdown·검색 글로 바뀐다', () => {
    const enml = docToEnml(doc);
    expect(enml).toContain('<a href="https://example.com/a">예시 &lt;제목&gt;</a>');
    expect(enml).toContain('설명');
    expect(summarize(doc).contentText).toContain('예시 <제목> 설명 https://example.com/a');
  });
  it('위험한 주소는 링크로 만들지 않는다', () => {
    const bad = { type: 'doc', content: [{ type: 'linkCard', attrs: { href: 'javascript:alert(1)', title: 'x' } }] };
    expect(docToEnml(bad)).not.toContain('javascript:');
  });
});

describe('글꼴·글자 크기', () => {
  it('ENML 왕복과 위험한 값 거르기', () => {
    const doc = enmlToDoc('<en-note><div><span style="font-family:Georgia, serif;font-size:18pt;color:#e5484d">가</span><span style="font-family:x;}body{;font-size:900px">나</span></div></en-note>');
    const marks = (doc.content as { content: { text: string; marks?: { type: string; attrs: Record<string, unknown> }[] }[] }[])[0].content;
    expect(marks[0].marks?.[0].attrs).toEqual({ color: '#e5484d', fontFamily: 'Georgia, serif', fontSize: '24px' });
    expect(marks[1].marks?.[0].attrs).toEqual({ fontFamily: 'x' }); // 900px는 버리고 '}body{' 는 style로 못 넘어간다
    const back = docToEnml(doc);
    expect(back).toContain('font-family:Georgia, serif;');
    expect(back).toContain('font-size:24px;');
  });
});
