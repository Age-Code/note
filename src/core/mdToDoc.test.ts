import { describe, expect, it } from 'vitest';
import { markdownToDoc, mdInline } from './mdToDoc';
import { parseJourneyEntry } from './journey';
import type { PMNode } from './enex';

const types = (d: PMNode) => (d.content ?? []).map((n) => n.type);
const plain = (n: PMNode): string => (n.text ?? '') + (n.content ?? []).map(plain).join('');

describe('Markdown → 문서', () => {
  it('제목·문단·구분선·인용·코드', () => {
    const d = markdownToDoc('# 제주 첫날\n\n## 오전\n성산일출봉\n바람이 셌다\n\n---\n> 오래 기억할 것\n> 둘째 줄\n\n```js\nlet a = 1;\n```');
    expect(types(d)).toEqual(['heading', 'heading', 'paragraph', 'paragraph', 'horizontalRule', 'blockquote', 'codeBlock']);
    expect(d.content![0]).toMatchObject({ attrs: { level: 1 }, content: [{ text: '제주 첫날' }] });
    expect(d.content![1].attrs).toEqual({ level: 2 });
    expect(d.content![5].content!.map(plain)).toEqual(['오래 기억할 것', '둘째 줄']);
    expect(d.content![6]).toMatchObject({ attrs: { language: 'js' }, content: [{ text: 'let a = 1;' }] });
  });

  it('굵게·기울임·취소선·코드·링크', () => {
    const n = mdInline('**굵게** *기울임* _또_ ~~취소~~ `코드` [사이트](https://a.b/c) 그리고 https://x.y/z.');
    const pick = (t: string) => n.find((x) => x.text === t)!.marks!.map((m) => m.type);
    expect(pick('굵게')).toEqual(['bold']);
    expect(pick('기울임')).toEqual(['italic']);
    expect(pick('또')).toEqual(['italic']);
    expect(pick('취소')).toEqual(['strike']);
    expect(pick('코드')).toEqual(['code']);
    expect(n.find((x) => x.text === '사이트')!.marks).toEqual([{ type: 'link', attrs: { href: 'https://a.b/c' } }]);
    expect(n.find((x) => x.text === 'https://x.y/z')!.marks![0].attrs).toEqual({ href: 'https://x.y/z' });
    expect(n.map((x) => x.text).join('')).toBe('굵게 기울임 또 취소 코드 사이트 그리고 https://x.y/z.');
  });

  it('겹친 서식, 낱말 속 밑줄·별표 하나는 그대로', () => {
    const n = mdInline('***아주*** snake_case_name a * b * c');
    expect(n[0]).toMatchObject({ text: '아주' });
    expect(n[0].marks!.map((m) => m.type).sort()).toEqual(['bold', 'italic']);
    expect(n.map((x) => x.text).join('')).toBe('아주 snake_case_name a * b * c');
  });

  it('위험한 링크는 글자로만', () => {
    const n = mdInline('[누르기](javascript:alert(1))');
    expect(n.some((x) => x.marks?.some((m) => m.type === 'link'))).toBe(false);
  });

  it('목록·체크리스트·번호 목록·겹친 목록', () => {
    const d = markdownToDoc('- 사과\n- 배\n  - 작은 배\n\n- [ ] 짐 싸기\n- [x] 표 사기\n\n3. 셋\n4. 넷');
    expect(types(d)).toEqual(['bulletList', 'taskList', 'orderedList']);
    const [ul, tl, ol] = d.content!;
    expect(ul.content!.length).toBe(2);
    expect(ul.content![1].content!.map((c) => c.type)).toEqual(['paragraph', 'bulletList']);
    expect(plain(ul.content![1].content![1])).toBe('작은 배');
    expect(tl.content!.map((c) => c.attrs)).toEqual([{ checked: false }, { checked: true }]);
    expect(tl.content!.map(plain)).toEqual(['짐 싸기', '표 사기']);
    expect(ol.attrs).toEqual({ start: 3 });
  });

  it('날짜처럼 생긴 줄은 번호 목록이 아니다', () => {
    expect(types(markdownToDoc('2024. 12. 3. 맑음\n12. 3. 흐림'))).toEqual(['paragraph', 'paragraph']);
  });

  it('아주 깊게 겹쳐도 멈추지 않는다', () => {
    const deep = Array.from({ length: 3000 }, (_, i) => `${' '.repeat(i * 2)}- ${i}`).join('\n');
    const d = markdownToDoc(deep + '\n' + '>'.repeat(5000) + ' 인용\n' + '*'.repeat(4000) + 'x');
    expect(d.content!.length).toBeGreaterThan(0);
  });
});

describe('Journey Markdown 항목', () => {
  it('첫 # 제목은 노트 제목, 나머지는 서식으로', () => {
    const e = parseJourneyEntry({ id: 'm1', date_journal: Date.UTC(2023, 6, 1), type: 'markdown', text: '# 우도 자전거\n**바람**이 셌다\n- [x] 땅콩 아이스크림\n> 다시 오자' })!;
    expect(e.title).toBe('우도 자전거');
    expect(types(e.doc)).toEqual(['paragraph', 'taskList', 'blockquote']);
    expect(e.doc.content![0].content![0]).toMatchObject({ text: '바람', marks: [{ type: 'bold' }] });
    expect(JSON.stringify(e.doc)).not.toMatch(/\*\*|# |\[x\]/);
  });
});

describe('Markdown 읽기 속도', () => {
  it('닫히지 않는 기호가 많은 긴 줄도 금방 끝난다', () => {
    for (const unit of ['*a ', '_a ', '~~a ', '`a ', '[a ', '![a ', '**a ', '<http:a ']) {
      const line = unit.repeat(Math.ceil(19_000 / unit.length));
      const t = performance.now();
      const n = mdInline(line);
      expect(performance.now() - t).toBeLessThan(1000);
      if (unit !== '`a ') expect(n.map((x) => x.text).join('')).toBe(line); // '`'끼리는 코드로 닫힌다
    }
  });
});
