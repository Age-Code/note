/**
 * 본문 안 작업 줄 (Evernote: 툴바 Task 단추를 누르면 커서가 있는 줄이 작업으로 바뀐다).
 * 작업 자체(마감·알림·플래그·담당자)는 따로 동기화하는 Task이고, 본문에는 그 작업을 가리키는 줄(noteTask 노드)만 둔다.
 * title은 휴대폰·내보내기·검색용 사본이다(화면은 작업의 지금 제목을 보여 주고, 다르면 사본을 맞춘다).
 * 웹·데스크톱은 renderTask로 React 줄을 그리고, 휴대폰 편집기는 아래 DOM 줄(taskInfo로 받은 상태)을 쓴다.
 */
import { Node, mergeAttributes } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';

export const NOTE_TASK = 'noteTask';

export interface TaskLineInfo { title: string; done: boolean; due?: string; flagged?: boolean }
export interface TaskLineControl {
  /** 본문 사본 제목 맞추기 */
  setTitle(title: string): void;
  /** 이 줄 지우기 (작업은 그대로) */
  remove(): void;
  /** 줄 뒤에 커서 두기 */
  focusAfter(): void;
  editable(): boolean;
}
export interface NoteTaskOptions {
  /** 웹: 이 dom 안에 작업 줄을 그리고 정리 함수를 돌려준다 */
  renderTask?(dom: HTMLElement, attrs: { guid: string; title: string }, ctl: TaskLineControl): (() => void) | void;
  /** 휴대폰: 줄을 눌렀을 때 (작업 화면 열기) */
  openTask?(guid: string): void;
  /** 휴대폰: 동그라미를 눌렀을 때 (끝냄 바꾸기) */
  toggleTask?(guid: string): void;
}

// 휴대폰 편집기: 앱이 보내 준 작업 상태 (guid → 상태). 바뀌면 줄을 다시 그린다
const info = new Map<string, TaskLineInfo>();
const subs = new Set<() => void>();
export function setTaskInfo(list: ({ guid: string } & TaskLineInfo)[]) {
  info.clear();
  for (const t of list) info.set(t.guid, t);
  subs.forEach((f) => f());
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    noteTask: { insertNoteTask: (attrs: { guid: string; title: string }) => ReturnType };
  }
}

export const NoteTask = Node.create<NoteTaskOptions>({
  name: NOTE_TASK,
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addOptions: () => ({}),
  addAttributes: () => ({
    guid: { default: null, parseHTML: (e) => e.getAttribute('data-guid'), renderHTML: (a) => ({ 'data-guid': a.guid }) },
    title: { default: '', parseHTML: (e) => e.getAttribute('data-title') ?? e.textContent?.replace(/^☐\s*/, '') ?? '', renderHTML: (a) => ({ 'data-title': a.title }) },
  }),
  parseHTML: () => [{ tag: 'div[data-note-task]', priority: 100 }],
  renderHTML({ node, HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-note-task': '', class: 'sn-task-line' }), `☐ ${node.attrs.title || '제목 없는 작업'}`];
  },
  renderText: ({ node }) => `☐ ${node.attrs.title || '제목 없는 작업'}`,
  addCommands() {
    return {
      insertNoteTask: (attrs) => ({ commands }) => commands.insertContent({ type: NOTE_TASK, attrs }),
    };
  },
  addNodeView() {
    const opts = this.options;
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div');
      dom.className = 'sn-task-line';
      dom.setAttribute('data-note-task', '');
      dom.contentEditable = 'false';
      let cur: PMNode = node;
      const pos = () => (typeof getPos === 'function' ? getPos() : undefined);
      const ctl: TaskLineControl = {
        setTitle: (title) => {
          const p = pos();
          if (p == null || cur.attrs.title === title || !editor.isEditable) return;
          editor.view.dispatch(editor.state.tr.setNodeMarkup(p, undefined, { ...cur.attrs, title }).setMeta('addToHistory', false));
        },
        remove: () => {
          const p = pos();
          if (p != null) editor.chain().focus().deleteRange({ from: p, to: p + cur.nodeSize }).run();
        },
        focusAfter: () => {
          const p = pos();
          if (p == null) return;
          const after = p + cur.nodeSize;
          const doc = editor.state.doc;
          if (after >= doc.content.size || !doc.resolve(after).nodeAfter?.isTextblock) editor.chain().insertContentAt(after, { type: 'paragraph' }).focus(after + 1).run();
          else editor.chain().focus(after + 1).run();
        },
        editable: () => editor.isEditable,
      };
      let cleanup: (() => void) | void;
      let unsub: (() => void) | undefined;
      const draw = () => {
        const g = String(cur.attrs.guid ?? '');
        dom.setAttribute('data-guid', g);
        if (opts.renderTask) return;
        const i = info.get(g);
        const title = i?.title ?? (cur.attrs.title || '제목 없는 작업');
        dom.replaceChildren();
        const box = document.createElement('button');
        box.type = 'button';
        box.className = `sn-task-box${i?.done ? ' done' : ''}`;
        box.setAttribute('aria-label', i?.done ? '작업 끝냄 취소' : '작업 끝내기');
        box.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); opts.toggleTask?.(g); });
        const t = document.createElement('span');
        t.className = `sn-task-title${i?.done ? ' done' : ''}`;
        t.textContent = title;
        dom.append(box, t);
        if (i?.due) { const d = document.createElement('span'); d.className = 'sn-task-due'; d.textContent = i.due; dom.append(d); }
        if (i?.flagged) { const f = document.createElement('span'); f.className = 'sn-task-flag'; f.textContent = '⚑'; dom.append(f); }
      };
      if (opts.renderTask) cleanup = opts.renderTask(dom, { guid: String(node.attrs.guid ?? ''), title: String(node.attrs.title ?? '') }, ctl);
      else {
        dom.addEventListener('click', () => { const g = cur.attrs.guid; if (g) opts.openTask?.(String(g)); });
        subs.add(draw);
        unsub = () => subs.delete(draw);
      }
      draw();
      return {
        dom,
        update: (n) => {
          if (n.type.name !== NOTE_TASK || n.attrs.guid !== cur.attrs.guid) return false;
          cur = n;
          draw();
          return true;
        },
        stopEvent: (e) => !(e.type.startsWith('drag') || e.type === 'drop'),
        ignoreMutation: () => true,
        destroy: () => { cleanup?.(); unsub?.(); },
      };
    };
  },
});

/** 문서에 든 작업 줄의 작업 guid들 */
export function noteTaskGuids(doc: { descendants(f: (n: PMNode) => boolean | void): void }): Set<string> {
  const out = new Set<string>();
  doc.descendants((n) => { if (n.type.name === NOTE_TASK && n.attrs.guid) out.add(String(n.attrs.guid)); });
  return out;
}
