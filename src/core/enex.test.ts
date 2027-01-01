// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { ENEX_TASK_GROUP, buildEnex, bytesToBase64, base64ToBytes, docToEnml, enmlToDoc, fillTaskGroups, formatEnexDate, parseEnex, parseEnexDate } from './enex';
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
  it('표의 열 너비와 행 높이가 오가도 남는다', () => {
    const c = (text: string, colwidth: number[]) => ({ type: 'tableCell', attrs: { colspan: colwidth.length, rowspan: 1, colwidth }, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
    const table = { type: 'table', content: [{ type: 'tableRow', attrs: { rowHeight: 80 }, content: [c('a', [90]), c('b', [210])] }, { type: 'tableRow', content: [c('합침', [90, 210])] }] };
    const [src] = parseEnex(sample);
    const [n] = parseEnex(buildEnex([{ title: 't', created: src.created!, updated: src.updated!, tags: [], attributes: src.attributes, content: { type: 'doc', content: [table] }, resources: [] }]));
    expect(n.content.content![0]).toEqual(table);
  });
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

describe('Evernote 작업(<task>)', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?><en-export><note><title>작업 노트</title>
<content><![CDATA[<en-note><div>위</div><div style="--en-task-group:true; --en-id:AAA-1;"></div><table><tr><td><div style="--en-task-group:true;--en-id:bbb-2;"></div></td></tr></table></en-note>]]></content>
<task><title>둘째</title><created>20260922T073124Z</created><taskStatus>open</taskStatus><taskFlag>true</taskFlag><sortWeight>N</sortWeight><taskGroupNoteLevelID>aaa-1</taskGroupNoteLevelID><dueDate>20261002T215959Z</dueDate><dueDateUIOption>date_only</dueDateUIOption><timeZone>Europe/Amsterdam</timeZone></task>
<task><title>첫째</title><taskStatus>completed</taskStatus><statusUpdated>20260923T000000Z</statusUpdated><sortWeight>M</sortWeight><taskGroupNoteLevelID>aaa-1</taskGroupNoteLevelID><dueDate>20261005T030000Z</dueDate><dueDateUIOption>date_time</dueDateUIOption><reminder><reminderDate>20261004T000000Z</reminderDate><reminderStatus>active</reminderStatus></reminder></task>
<task><title>표 안</title><taskStatus>open</taskStatus><sortWeight>A</sortWeight><taskGroupNoteLevelID>bbb-2</taskGroupNoteLevelID></task>
<task><title>자리 없음</title><taskStatus>open</taskStatus><sortWeight>A</sortWeight><taskGroupNoteLevelID>zzz</taskGroupNoteLevelID></task>
</note></en-export>`;
  const [n] = parseEnex(xml);

  it('작업 속성을 읽는다', () => {
    expect(n.tasks.map((t) => t.title)).toEqual(['둘째', '첫째', '표 안', '자리 없음']);
    const [second, first] = n.tasks;
    expect(second).toMatchObject({ done: false, flagged: true, dueAllDay: true, group: 'aaa-1', sortWeight: 'N' });
    // 암스테르담의 10월 2일 끝 → 이 기기의 10월 2일 0시
    expect(second.due).toBe(new Date(2026, 9, 2).getTime());
    expect(first).toMatchObject({ done: true, completed: Date.UTC(2026, 8, 23), dueAllDay: false, due: Date.UTC(2026, 9, 5, 3), remindAt: Date.UTC(2026, 9, 4) });
  });

  it('작업 묶음 자리를 작업 줄로 바꾼다', () => {
    const line = (title: string) => ({ type: 'noteTask', attrs: { guid: title, title } });
    const doc = fillTaskGroups(n.content, new Map([['aaa-1', [line('첫째'), line('둘째')]], ['bbb-2', [line('표 안')]], ['zzz', [line('자리 없음')]]]));
    expect(JSON.stringify(doc)).not.toContain(ENEX_TASK_GROUP);
    expect(doc.content!.map((b) => b.type)).toEqual(['noteTask', 'paragraph', 'noteTask', 'noteTask', 'table']);
    expect(doc.content![0].attrs!.title).toBe('자리 없음');
    expect(JSON.stringify(doc.content![4])).toContain('표 안');
    // 줄이 없는 자리는 지우고, 비는 칸은 빈 문단
    const empty = fillTaskGroups(n.content, new Map());
    expect(empty.content!.map((b) => b.type)).toEqual(['paragraph', 'table']);
    expect(empty.content![1].content![0].content![0].content).toEqual([{ type: 'paragraph' }]);
  });
});
