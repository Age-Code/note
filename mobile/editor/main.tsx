/**
 * 모바일 노트 편집기 페이지. 앱의 WebView 안에서 돈다.
 * 웹 앱과 같은 Tiptap 확장(src/ui/Editor.tsx의 noteExtensions와 같은 목록)과 첨부 노드(src/ui/fileNodes.tsx)를 써서
 * 표·첨부·체크리스트가 든 노트를 모바일에서 고쳐도 내용이 빠지지 않는다.
 * 첨부 내용은 앱에 요청해 data: 주소로 받는다(needFile ↔ file).
 */
import { createRoot } from 'react-dom/client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useEditor, EditorContent, type Editor } from '@tiptap/react';
import { DOMSerializer } from '@tiptap/pm/model';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { NoteTableKit } from '../../src/ui/tableResize';
import { AttachmentNode, ImageNode } from '../../src/ui/fileNodes';
import { safeDoc } from '../../src/core/safeDoc';
import { isRealEdit } from '../../src/core/realEdit';
import type { FileSource } from '../../src/ui/fileSource';
import type { ActiveState, Command, FoundItem, FromEditor, ToEditor } from '../src/editor/protocol';
import { setTaskInfo } from '../../src/ui/noteTaskNode';
import { domPrompt, encryptSelection, insertMath, insertToggle, richExtensions, type RichOptions } from '../../src/ui/editorKit';
import { setMermaidBase } from '../../src/ui/mermaidRender';
import { currentTableFiltered } from '../../src/ui/tableTools';
import { clearFind, FindInNote, findState, holdFind, replaceAll, replaceCurrent, setFindQuery, stepFind } from '../../src/ui/findInNote';
import '../../src/index.css';
import './mobile.css';

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage(s: string): void };
    __note: { receive(m: ToEditor): void };
  }
}

/** 고른 범위를 HTML로 (웹 AI 편집 창과 같은 방식) */
function selectionHtml(editor: Editor, from: number, to: number): string {
  if (from === to) return '';
  const div = document.createElement('div');
  div.appendChild(DOMSerializer.fromSchema(editor.schema).serializeFragment(editor.state.doc.slice(from, to).content));
  return div.innerHTML;
}

function send(m: FromEditor) {
  const s = JSON.stringify(m);
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(s);
  else window.parent?.postMessage({ __note: s }, '*');
}

// ── 첨부: 앱에 요청해서 받는다 ───────────────────────
let nextId = 1;
const waiting = new Map<number, (url: string | null) => void>();
const urlCache = new Map<string, Promise<string | null>>();
/** 그린 주소 → 첨부 (열기·내려받기를 앱으로 넘길 때 쓴다) */
const byUrl = new Map<string, { hash: string; mime: string }>();

const adds = new Map<number, (r: { hash: string | null; error?: string }) => void>();
function toBase64(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

const appFiles: FileSource = {
  async read() {
    return null;
  },
  /** 그림 위에 그린 결과를 앱에 저장 */
  add(data, mime) {
    const id = nextId++;
    return new Promise<string>((resolve, reject) => {
      adds.set(id, (r) => (r.hash ? resolve(r.hash) : reject(new Error(r.error ?? '저장하지 못했습니다.'))));
      send({ type: 'addFile', id, base64: toBase64(data), mime });
    });
  },
  url(hash, mime = 'application/octet-stream') {
    let p = urlCache.get(hash);
    if (!p) {
      p = new Promise<string | null>((resolve) => {
        const id = nextId++;
        waiting.set(id, resolve);
        send({ type: 'needFile', id, hash, mime });
      });
      p.then((u) => {
        if (u) byUrl.set(u, { hash, mime });
        else urlCache.delete(hash);
      });
      urlCache.set(hash, p);
    }
    return p;
  },
};

// 첨부 카드의 '열기'·'내려받기'는 브라우저 동작(window.open, a.click) 대신 앱이 처리한다(공유 시트로 열기).
function fileNameFor(url: string): string {
  const el = [...document.querySelectorAll<HTMLElement>('[data-hash]')].find((e) => e.getAttribute('data-hash') === byUrl.get(url)?.hash);
  return el?.getAttribute('data-file-name') || el?.textContent?.trim() || '파일';
}
function openInApp(url: string) {
  const f = byUrl.get(url);
  if (f) send({ type: 'openFile', hash: f.hash, mime: f.mime, fileName: fileNameFor(url) });
}
window.open = ((url?: string | URL) => {
  if (url) openInApp(String(url));
  return null;
}) as typeof window.open;
const origClick = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
  if (byUrl.has(this.href) || byUrl.has(this.getAttribute('href') ?? '')) openInApp(this.getAttribute('href') ?? this.href);
  else origClick.call(this);
};

const files = { source: appFiles, onError: (message: string) => send({ type: 'error', message }), noPdfSketch: true };

// ── [[ 노트 찾기 · @ 사람 찾기: 앱에 묻고 답을 기다린다 ──
const finds = new Map<number, (items: FoundItem[]) => void>();
function ask(kind: 'notes' | 'people', query: string): Promise<FoundItem[]> {
  const id = nextId++;
  return new Promise((resolve) => {
    const t = setTimeout(() => { finds.delete(id); resolve([]); }, 4000);
    finds.set(id, (items) => { clearTimeout(t); resolve(items); });
    send({ type: 'find', id, kind, query });
  });
}
const rich: RichOptions = {
  findNotes: async (q) => (await ask('notes', q)).filter((i) => i.guid).map((i) => ({ guid: i.guid!, title: i.title ?? '', hint: i.hint })),
  openNote: (guid) => send({ type: 'openNote', guid }),
  openTask: (guid) => send({ type: 'openTask', guid }),
  toggleTask: (guid) => send({ type: 'toggleTask', guid }),
  findPeople: async (q) => (await ask('people', q)).filter((i) => i.email).map((i) => ({ email: i.email!, label: i.label ?? i.email!, hint: i.hint })),
  peopleEmpty: '이 노트를 볼 수 있는 다른 사람이 없습니다. 공유하면 @로 언급할 수 있어요',
  onMention: (p) => send({ type: 'mentioned', email: p.email, label: p.label }),
  openUrl: (url) => send({ type: 'openUrl', url }),
};

function sendFind(editor: Editor) {
  const s = findState(editor.state);
  send({ type: 'findState', index: s.index, total: s.matches.length });
}

function extensions(placeholder: string) {
  return [
    StarterKit.configure({ link: { openOnClick: false, autolink: true } }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Placeholder.configure({ placeholder }),
    NoteTableKit,
    ImageNode.configure(files),
    AttachmentNode.configure(files),
    ...richExtensions(rich),
    FindInNote,
  ];
}

/** 인쇄용 HTML: 지금 그려진 본문(그림은 data: 주소, 수식은 KaTeX 결과)과 이 페이지의 스타일 */
function printHtml(editor: Editor): string {
  const c = editor.view.dom.cloneNode(true) as HTMLElement;
  c.querySelectorAll('button, .sn-ai-file, .ProseMirror-gapcursor, .ProseMirror-separator').forEach((e) => e.remove());
  c.querySelectorAll('[contenteditable]').forEach((e) => e.removeAttribute('contenteditable'));
  c.querySelectorAll('[data-type="detailsContent"][hidden]').forEach((e) => e.removeAttribute('hidden'));
  c.querySelectorAll('[data-type="details"]').forEach((e) => e.classList.add('is-open'));
  c.removeAttribute('contenteditable');
  const css = [...document.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n');
  return `<!doctype html><html data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}
@page { margin: 16mm 14mm; } body { background: #fff; color: #111; margin: 0; } img { max-width: 100%; } .sn-prose { color: #111; }
/* 너비를 정한 표는 종이 폭에 맞춰 줄인다 */ .sn-prose .sn-table { width: auto !important; } .sn-prose table[style^='width:'] { table-layout: auto; width: auto !important; max-width: 100%; }
h1.sn-print-title { font-size: 24pt; margin: 0 0 4px; } .sn-print-meta { font-size: 9pt; color: #666; margin-bottom: 14pt; }</style></head><body>__TITLE__<div class="sn-prose">${c.innerHTML}</div></body></html>`;
}

function activeOf(e: Editor): ActiveState {
  return {
    bold: e.isActive('bold'), italic: e.isActive('italic'), underline: e.isActive('underline'), strike: e.isActive('strike'), code: e.isActive('code'),
    h1: e.isActive('heading', { level: 1 }), h2: e.isActive('heading', { level: 2 }), h3: e.isActive('heading', { level: 3 }),
    bulletList: e.isActive('bulletList'), orderedList: e.isActive('orderedList'), taskList: e.isActive('taskList'),
    blockquote: e.isActive('blockquote'), codeBlock: e.isActive('codeBlock'), link: e.isActive('link'), table: e.isActive('table'),
    canUndo: e.can().undo(), canRedo: e.can().redo(),
  };
}

function run(e: Editor, name: Command) {
  const c = e.chain().focus();
  switch (name) {
    case 'bold': return c.toggleBold().run();
    case 'italic': return c.toggleItalic().run();
    case 'underline': return c.toggleUnderline().run();
    case 'strike': return c.toggleStrike().run();
    case 'code': return c.toggleCode().run();
    case 'h1': return c.toggleHeading({ level: 1 }).run();
    case 'h2': return c.toggleHeading({ level: 2 }).run();
    case 'h3': return c.toggleHeading({ level: 3 }).run();
    case 'paragraph': return c.setParagraph().run();
    case 'bulletList': return c.toggleBulletList().run();
    case 'orderedList': return c.toggleOrderedList().run();
    case 'taskList': return c.toggleTaskList().run();
    case 'blockquote': return c.toggleBlockquote().run();
    case 'codeBlock': return c.toggleCodeBlock().run();
    case 'hr': return c.setHorizontalRule().run();
    case 'table': return e.isActive('table') ? c.addRowAfter().run() : c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
    case 'tableRowBefore': return c.addRowBefore().run();
    case 'tableRowAfter': return c.addRowAfter().run();
    case 'tableColBefore': return c.insertTableColumn('before').run();
    case 'tableColAfter': return c.insertTableColumn('after').run();
    case 'tableRowDelete':
      if (!c.deleteRow().run()) send({ type: 'error', message: '마지막 행은 지울 수 없습니다. 표 삭제를 쓰세요.' });
      return;
    case 'tableColDelete':
      if (!c.deleteColumn().run()) send({ type: 'error', message: '마지막 열은 지울 수 없습니다. 표 삭제를 쓰세요.' });
      return;
    case 'tableColWider': return c.stepColumnWidth(40).run();
    case 'tableColNarrower': return c.stepColumnWidth(-40).run();
    case 'tableRowTaller': return c.stepRowHeight(20).run();
    case 'tableRowShorter': return c.stepRowHeight(-20).run();
    case 'tableSizeReset': return c.resetTableSize().run();
    case 'tableHeaderRow': return c.toggleHeaderRow().run();
    case 'tableDelete': return c.deleteTable().run();
    case 'undo': return c.undo().run();
    case 'redo': return c.redo().run();
    case 'indent': return e.isActive('taskItem') ? c.sinkListItem('taskItem').run() : c.sinkListItem('listItem').run();
    case 'outdent': return e.isActive('taskItem') ? c.liftListItem('taskItem').run() : c.liftListItem('listItem').run();
    case 'blur': return e.commands.blur();
    case 'focusEnd': return e.commands.focus('end');
    case 'noteLink': return c.insertContent('[[').run();
    case 'mention': return c.insertContent(' @').run();
    case 'toggle': return insertToggle(e);
    case 'callout': return c.toggleCallout().run();
    case 'toc': return c.insertToc().run();
    case 'math': return void insertMath(e, false, rich);
    case 'mathBlock': return void insertMath(e, true, rich);
    case 'encrypt':
      if (e.state.selection.empty) return send({ type: 'error', message: '암호화할 글을 먼저 고르세요.' });
      return void encryptSelection(e);
    case 'diagram': return c.insertMermaid().run();
    case 'tableSortAsc':
    case 'tableSortDesc':
      if (!c.sortTableByColumn(name === 'tableSortAsc' ? 'asc' : 'desc').run()) send({ type: 'error', message: '표 안에 커서를 두세요. 세로로 합친 칸이 있으면 정렬할 수 없습니다.' });
      return;
    case 'tableFreeze':
      if (!c.toggleTableFreeze().run()) send({ type: 'error', message: '고정할 표의 열에 커서를 두세요.' });
      return;
    case 'tableFilter': {
      if (!e.isActive('table')) return send({ type: 'error', message: '거를 표의 열에 커서를 두세요.' });
      const cur = currentTableFiltered(e.state);
      return void domPrompt('이 열로 행 거르기', cur?.text ?? '', '이 글이 든 행만 보입니다. 비우고 확인하면 필터를 풉니다. 노트 내용은 바뀌지 않습니다.').then((t) => {
        if (t != null) e.chain().focus().filterTableColumn(t).run();
      });
    }
  }
}

/** load 뒤, 편집기가 뜨기 전에 온 메시지 (작업 상태·찾기 등) */
const early: ToEditor[] = [];

function App({ init }: { init: Extract<ToEditor, { type: 'load' }> }) {
  const exts = useMemo(() => extensions(init.placeholder), [init.placeholder]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editor = useEditor({
    extensions: exts,
    content: safeDoc(init.content) as object,
    editable: init.editable,
    autofocus: init.autofocus ? 'end' : false,
    editorProps: { attributes: { class: 'sn-prose', autocapitalize: 'sentences' } },
    onUpdate: ({ editor, transaction }) => {
      if (!isRealEdit(transaction)) return; // 편집기가 모양만 다듬은 것
      // 글자마다 보내지 않고 잠깐 멈췄을 때 보낸다(앱이 저장)
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => send({ type: 'change', content: editor.getJSON() }), 300);
    },
    onSelectionUpdate: ({ editor }) => send({ type: 'state', active: activeOf(editor) }),
    onTransaction: ({ editor }) => send({ type: 'state', active: activeOf(editor) }),
    onFocus: () => send({ type: 'focus', focused: true }),
    onBlur: ({ editor }) => {
      send({ type: 'focus', focused: false });
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
        send({ type: 'change', content: editor.getJSON() });
      }
    },
  });

  useEffect(() => {
    if (!editor) return;
    window.__note.receive = (m) => {
      switch (m.type) {
        case 'load':
          setMermaidBase(m.serverUrl ?? null);
          editor.setEditable(m.editable);
          editor.commands.setContent(safeDoc(m.content) as object, { emitUpdate: false });
          document.documentElement.dataset.theme = m.theme;
          break;
        case 'command':
          run(editor, m.name);
          break;
        case 'link':
          if (!m.href) editor.chain().focus().extendMarkRange('link').unsetLink().run();
          else editor.chain().focus().extendMarkRange('link').setLink({ href: m.href }).run();
          break;
        case 'insert':
          editor.chain().focus().insertContent(m.nodes).run();
          break;
        case 'file':
          waiting.get(m.id)?.(m.dataUrl);
          waiting.delete(m.id);
          break;
        case 'added':
          adds.get(m.id)?.({ hash: m.hash, error: m.error });
          adds.delete(m.id);
          break;
        case 'printHtml':
          send({ type: 'printHtml', id: m.id, html: printHtml(editor) });
          break;
        case 'found':
          finds.get(m.id)?.(m.items);
          finds.delete(m.id);
          break;
        case 'theme':
          document.documentElement.dataset.theme = m.theme;
          break;
        case 'tasks':
          setTaskInfo(m.list);
          break;
        case 'findQuery':
          if (m.query) {
            setFindQuery(editor, m.query, m.caseSensitive);
            if (m.hold) holdFind(editor);
          } else clearFind(editor);
          sendFind(editor);
          break;
        case 'findStep':
          stepFind(editor, m.dir);
          sendFind(editor);
          break;
        case 'findReplace':
          if (m.all) replaceAll(editor, m.text);
          else replaceCurrent(editor, m.text);
          sendFind(editor);
          break;
        case 'snapshot': {
          const { from, to } = editor.state.selection;
          send({ type: 'snapshot', id: m.id, selection: selectionHtml(editor, from, to), whole: editor.getHTML(), from, to });
          break;
        }
        case 'apply': {
          const size = editor.state.doc.content.size;
          const from = Math.min(m.from, size), to = Math.min(m.to, size);
          const c = editor.chain();
          if (m.how === 'all') c.setContent(m.html, { emitUpdate: true }).run();
          else if (m.how === 'replace' && from !== to) c.insertContentAt({ from, to }, m.html).run();
          else if (m.how === 'end') c.insertContentAt(size, m.html).run();
          else c.insertContentAt(to, m.html).run();
          break;
        }
      }
    };
    early.splice(0).forEach((m) => window.__note.receive(m));
    send({ type: 'state', active: activeOf(editor) });
    // 빈 곳을 눌러도 본문 끝에 커서가 가게
    const tapBelow = (ev: MouseEvent) => {
      if (editor.isEditable && ev.target === document.getElementById('page')) editor.commands.focus('end');
    };
    document.addEventListener('click', tapBelow);
    return () => document.removeEventListener('click', tapBelow);
  }, [editor]);

  return (
    <div id="page">
      <EditorContent editor={editor} />
    </div>
  );
}

// 앱이 load를 보내면 그린다. 그 전 메시지는 무시(앱은 ready를 받은 뒤에 보낸다). load 뒤 편집기가 뜨기 전에 온 것은 모아 두었다 처리한다.
let root: ReturnType<typeof createRoot> | null = null;
window.__note = {
  receive(m) {
    if (m.type === 'file') {
      waiting.get(m.id)?.(m.dataUrl);
      waiting.delete(m.id);
      return;
    }
    if (m.type !== 'load') { if (root) early.push(m); return; }
    setMermaidBase(m.serverUrl ?? null);
    document.documentElement.dataset.theme = m.theme;
    root ??= createRoot(document.getElementById('root')!);
    root.render(<App init={m} />);
  },
};
// iframe(웹 미리보기)에서 부모가 보내는 메시지
window.addEventListener('message', (ev) => {
  const d = ev.data as { __noteIn?: string } | null;
  if (d && typeof d.__noteIn === 'string') window.__note.receive(JSON.parse(d.__noteIn));
});
window.addEventListener('error', (ev) => send({ type: 'error', message: String(ev.message) }));
send({ type: 'ready' });
