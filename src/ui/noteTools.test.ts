// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { richExtensions } from './editorKit';
import { FindInNote, findMatches, findState, replaceAll, replaceCurrent, setFindQuery, stepFind } from './findInNote';
import { safeColor } from '../core/color';
import { docToEnml, enmlToDoc } from '../core/enex';
import { toMarkdown } from '../core/markdown';

let ed: Editor | null = null;
afterEach(() => { ed?.destroy(); ed = null; });
const make = (content: object) => (ed = new Editor({ element: document.createElement('div'), extensions: [StarterKit, ...richExtensions(), FindInNote], content }));
const p = (...content: object[]) => ({ type: 'paragraph', content });
const t = (text: string, marks?: object[]) => (marks ? { type: 'text', text, marks } : { type: 'text', text });

describe('노트 안 찾기·바꾸기', () => {
  it('굵게로 쪼개진 글자도 찾고, 대소문자 구분을 지킨다', () => {
    const e = make({ type: 'doc', content: [p(t('사과 '), t('Apple', [{ type: 'bold' }]), t('pie')), p(t('apple 사과'))] });
    expect(findMatches(e.state.doc, 'applepie').length).toBe(1);
    expect(findMatches(e.state.doc, 'apple').length).toBe(2);
    expect(findMatches(e.state.doc, 'apple', true).length).toBe(1);
    expect(findMatches(e.state.doc, '사과').length).toBe(2);
  });
  it('다음·이전으로 돌고, 하나 바꾸기·모두 바꾸기', () => {
    const e = make({ type: 'doc', content: [p(t('cat dog cat')), p(t('cat'))] });
    e.commands.setTextSelection(1);
    setFindQuery(e, 'cat', false);
    expect(findState(e.state).matches.length).toBe(3);
    expect(findState(e.state).index).toBe(0);
    stepFind(e, -1);
    expect(findState(e.state).index).toBe(2);
    stepFind(e, 1);
    replaceCurrent(e, '고양이');
    expect(e.getText()).toContain('고양이 dog cat');
    expect(findState(e.state).matches.length).toBe(2);
    expect(replaceAll(e, 'X')).toBe(2);
    expect(e.getText()).toBe('고양이 dog X\n\nX');
  });
});

describe('글자 서식·페이지 나누기', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'paragraph', attrs: { textAlign: 'center' }, content: [t('빨강', [{ type: 'textStyle', attrs: { color: '#e5484d' } }]), t('형광', [{ type: 'highlight', attrs: { color: '#fff3a3' } }]), t('2', [{ type: 'superscript' }])] },
      { type: 'pageBreak' },
      { type: 'paragraph', attrs: { textAlign: null }, content: [t('H'), t('2', [{ type: 'subscript' }]), t('O')] },
    ],
  };
  it('편집기에 넣었다 꺼내도 그대로', () => {
    const e = make(doc);
    const j = e.getJSON() as typeof doc;
    expect(j.content[0]).toMatchObject(doc.content[0]);
    expect(j.content[1].type).toBe('pageBreak');
    expect(JSON.stringify(j.content[2])).toContain('subscript');
  });
  it('ENEX로 내보냈다 가져와도 색·정렬·첨자·페이지 나누기가 남는다', () => {
    const enml = docToEnml(doc);
    expect(enml).toContain('text-align:center');
    expect(enml).toContain('page-break-after:always');
    const back = JSON.stringify(enmlToDoc(enml));
    expect(back).toContain('"textAlign":"center"');
    expect(back).toContain('"color":"#e5484d"');
    expect(back).toContain('"type":"highlight"');
    expect(back).toContain('"type":"superscript"');
    expect(back).toContain('"type":"subscript"');
    expect(back).toContain('"type":"pageBreak"');
  });
  it('이상한 색 값은 버린다', () => {
    expect(safeColor('#ABC')).toBe('#abc');
    expect(safeColor('rgb(1, 2, 3)')).toBe('rgb(1,2,3)');
    expect(safeColor('red;background:url(x)')).toBeNull();
    expect(safeColor('expression(alert(1))')).toBeNull();
    const enml = docToEnml({ type: 'doc', content: [p(t('x', [{ type: 'textStyle', attrs: { color: 'red;x:y' } }]))] });
    expect(enml).not.toContain('x:y');
  });
  it('Markdown 내보내기', () => {
    const md = toMarkdown('t', doc);
    expect(md).toContain('<sup>2</sup>');
    expect(md).toContain('page-break-after');
  });
});
