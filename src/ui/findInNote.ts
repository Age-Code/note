/**
 * 노트 안 찾기·바꾸기 (Evernote 'Find in note', ⌘F / Ctrl+F).
 * 문단마다 글자를 이어 붙여 찾으므로 굵게·링크로 쪼개진 글자도 한 번에 찾는다.
 */
import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';

export interface FindMatch { from: number; to: number }
interface FindState { query: string; caseSensitive: boolean; index: number; matches: FindMatch[] }

export const findKey = new PluginKey<FindState>('findInNote');
const EMPTY: FindState = { query: '', caseSensitive: false, index: 0, matches: [] };

/** 문서에서 query와 맞는 곳 (문단 경계는 넘지 않는다) */
export function findMatches(doc: PMNode, query: string, caseSensitive = false): FindMatch[] {
  if (!query) return [];
  const q = caseSensitive ? query : query.toLowerCase();
  const out: FindMatch[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let text = '';
    const map: number[] = [];
    node.forEach((child, offset) => {
      const start = pos + 1 + offset;
      if (child.isText) {
        const t = child.text ?? '';
        for (let i = 0; i < t.length; i++) map.push(start + i);
        text += t;
      } else {
        map.push(start);
        text += '￼';
      }
    });
    const hay = caseSensitive ? text : text.toLowerCase();
    let i = hay.indexOf(q);
    while (i >= 0) {
      out.push({ from: map[i], to: map[i + q.length - 1] + 1 });
      i = hay.indexOf(q, i + Math.max(q.length, 1));
    }
    return false;
  });
  return out;
}

export const FindInNote = Extension.create({
  name: 'findInNote',
  addProseMirrorPlugins() {
    return [
      new Plugin<FindState>({
        key: findKey,
        state: {
          init: () => EMPTY,
          apply(tr, prev) {
            const meta = tr.getMeta(findKey) as Partial<FindState> | undefined;
            if (!meta && !tr.docChanged) return prev;
            const next = { ...prev, ...(meta ?? {}) };
            if (meta?.query !== undefined || meta?.caseSensitive !== undefined || tr.docChanged) next.matches = findMatches(tr.doc, next.query, next.caseSensitive);
            if (next.index >= next.matches.length) next.index = next.matches.length ? next.matches.length - 1 : 0;
            if (next.index < 0) next.index = 0;
            return next;
          },
        },
        props: {
          decorations(state) {
            const s = findKey.getState(state);
            if (!s || !s.matches.length) return null;
            return DecorationSet.create(state.doc, s.matches.map((m, i) => Decoration.inline(m.from, m.to, { class: i === s.index ? 'sn-find sn-find-current' : 'sn-find' })));
          },
        },
      }),
    ];
  },
});

export const findState = (state: EditorState): FindState => findKey.getState(state) ?? EMPTY;

function reveal(editor: Editor) {
  const s = findState(editor.state);
  const m = s.matches[s.index];
  if (!m) return;
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, m.from, m.to)).scrollIntoView());
}

export function setFindQuery(editor: Editor, query: string, caseSensitive: boolean) {
  const prev = findState(editor.state);
  // 같은 글을 다시 찾으면 지금 위치를 지키고, 새 글이면 커서 다음의 첫 결과로
  const head = editor.state.selection.from;
  editor.view.dispatch(editor.state.tr.setMeta(findKey, { query, caseSensitive, index: 0 }));
  const s = findState(editor.state);
  if (!s.matches.length) return;
  const keep = prev.query === query && prev.caseSensitive === caseSensitive ? prev.index : s.matches.findIndex((m) => m.from >= head);
  editor.view.dispatch(editor.state.tr.setMeta(findKey, { index: keep < 0 ? 0 : keep }));
  reveal(editor);
}

export function stepFind(editor: Editor, dir: 1 | -1) {
  const s = findState(editor.state);
  if (!s.matches.length) return;
  editor.view.dispatch(editor.state.tr.setMeta(findKey, { index: (s.index + dir + s.matches.length) % s.matches.length }));
  reveal(editor);
}

export function replaceCurrent(editor: Editor, text: string) {
  const s = findState(editor.state);
  const m = s.matches[s.index];
  if (!m || !editor.isEditable) return;
  const tr = editor.state.tr;
  if (text) tr.insertText(text, m.from, m.to);
  else tr.delete(m.from, m.to);
  editor.view.dispatch(tr);
  reveal(editor);
}

export function replaceAll(editor: Editor, text: string): number {
  const s = findState(editor.state);
  if (!s.matches.length || !editor.isEditable) return 0;
  const tr = editor.state.tr;
  // 뒤에서부터 바꿔야 앞 위치가 밀리지 않는다
  for (const m of [...s.matches].reverse()) {
    if (text) tr.insertText(text, m.from, m.to);
    else tr.delete(m.from, m.to);
  }
  editor.view.dispatch(tr);
  return s.matches.length;
}

export function clearFind(editor: Editor) {
  if (editor.isDestroyed) return;
  editor.view.dispatch(editor.state.tr.setMeta(findKey, { query: '', index: 0 }));
}
