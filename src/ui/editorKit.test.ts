// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { richExtensions } from './editorKit';

let ed: Editor | null = null;
afterEach(() => { ed?.destroy(); ed = null; });

const make = (content: object) => (ed = new Editor({ element: document.createElement('div'), extensions: [StarterKit, ...richExtensions()], content }));
const count = (e: Editor, type: string) => { let n = 0; e.state.doc.descendants((x) => { if (x.type.name === type) n++; }); return n; };

describe('편집기 추가 요소', () => {
  it('목차를 넣고 바로 글을 쳐도 목차가 남는다', () => {
    const e = make({ type: 'doc', content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '일정' }] }, { type: 'paragraph' }] });
    e.commands.setTextSelection(e.state.doc.content.size - 1);
    e.commands.insertToc();
    expect(count(e, 'toc')).toBe(1);
    expect(e.state.selection.$from.parent.type.name).toBe('paragraph');
    e.commands.insertContent('x');
    expect(count(e, 'toc')).toBe(1);
    expect(e.getText()).toContain('x');
  });
  it('문서 중간에 넣어도 목차가 남는다', () => {
    const e = make({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '앞' }] }, { type: 'paragraph' }, { type: 'paragraph', content: [{ type: 'text', text: '뒤' }] }] });
    e.commands.setTextSelection(4); // 빈 문단
    e.commands.insertToc();
    e.commands.insertContent('y');
    expect(count(e, 'toc')).toBe(1);
    expect(e.getText()).toMatch(/앞[\s\S]*y[\s\S]*뒤/);
  });
  it('콜아웃·노트 링크 JSON이 그대로 남는다', () => {
    const doc = { type: 'doc', content: [{ type: 'callout', attrs: { kind: 'warn' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '주의' }, { type: 'noteLink', attrs: { guid: 'g1', title: '회의록' } }] }] }] };
    const e = make(doc);
    expect(e.getJSON()).toEqual(doc);
  });
});
