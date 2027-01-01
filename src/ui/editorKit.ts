/**
 * 편집기 추가 요소 — 노트 링크([[), @멘션, 토글, 콜아웃, 목차, 수식.
 * 웹·데스크톱 편집기(src/ui/Editor.tsx)와 휴대폰 편집기(mobile/editor)가 같이 쓰므로 React 없이 DOM으로만 그린다.
 * 화면마다 다른 것(노트 찾기·열기, 사람 목록, 수식 고치기 창)은 RichOptions로 받는다.
 */
import { formatExtensions } from './formatKit';
import { Extension, Node, mergeAttributes, type Editor } from '@tiptap/core';
import { DOMParser as PMDOMParser, DOMSerializer, type Node as PMNode } from '@tiptap/pm/model';
import { seal, unseal } from '../core/crypt';
import { PluginKey, TextSelection } from '@tiptap/pm/state';
import Suggestion, { type SuggestionOptions, type SuggestionProps, type SuggestionKeyDownProps } from '@tiptap/suggestion';
import Mention from '@tiptap/extension-mention';
import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details';
import { Mathematics } from '@tiptap/extension-mathematics';
import 'katex/dist/katex.min.css';
import { Mermaid } from './diagram';
import { TableTools } from './tableTools';
import { TableResize } from './tableResize';
import { extraExtensions, type ExtraOptions } from './editorExtras';
import { NoteTask, type NoteTaskOptions } from './noteTaskNode';

export interface NoteRef {
  guid: string;
  title: string;
  /** 노트북 이름 등 */
  hint?: string;
}
export interface Person {
  email: string;
  label: string;
  hint?: string;
}

export interface RichOptions extends ExtraOptions, NoteTaskOptions {
  /** [[ 뒤에 쓴 글로 노트 찾기 */
  findNotes?(query: string): Promise<NoteRef[]> | NoteRef[];
  /** 노트 링크를 눌렀을 때 */
  openNote?(guid: string): void;
  /** @ 뒤에 쓴 글로 사람 찾기 (없으면 @멘션을 끈다) */
  findPeople?(query: string): Promise<Person[]> | Person[];
  /** 멘션을 넣은 뒤 (알림 보내기) */
  onMention?(person: Person): void;
  /** 사람 목록이 비었을 때 보일 말 */
  peopleEmpty?: string;
  /** 수식 고치기 창 (없으면 기본 입력 창) */
  editMath?(latex: string, block: boolean): Promise<string | null>;
}

export const NOTE_LINK = 'noteLink';
export const CALLOUT_KINDS = ['info', 'tip', 'warn', 'danger'] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];
const CALLOUT_ICON: Record<CalloutKind, string> = { info: 'ℹ️', tip: '💡', warn: '⚠️', danger: '⛔' };
const CALLOUT_LABEL: Record<CalloutKind, string> = { info: '알림', tip: '팁', warn: '주의', danger: '위험' };

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    callout: { setCallout: (kind?: CalloutKind) => ReturnType; toggleCallout: (kind?: CalloutKind) => ReturnType };
    toc: { insertToc: () => ReturnType };
    noteLink: { insertNoteLink: (ref: NoteRef) => ReturnType };
    encrypted: { setEncrypted: (attrs: { salt: string; iv: string; data: string; hint: string }) => ReturnType };
  }
}

// ───────────────────────── 고르기 목록 (멘션·노트 링크 공통) ─────────────────────────

export function popupRender<I>(cfg: { label(i: I): string; hint?(i: I): string | undefined; empty(query: string): string }): SuggestionOptions<I>['render'] {
  return () => {
    let el: HTMLDivElement | null = null;
    let props: SuggestionProps<I> | null = null;
    let idx = 0;
    const pick = (i: number) => {
      const it = props?.items[i];
      if (it !== undefined) props!.command(it);
    };
    const draw = () => {
      if (!el || !props) return;
      el.replaceChildren();
      const emptyText = props.items.length ? '' : cfg.empty(props.query);
      // 빈 말이 ''이면 제안 상자를 숨긴다 (= 계산처럼 맞는 것이 있을 때만 뜨는 제안)
      el.style.display = !props.items.length && !emptyText ? 'none' : '';
      if (!props.items.length && emptyText) {
        const e = document.createElement('div');
        e.className = 'sn-suggest-empty';
        e.textContent = emptyText;
        el.append(e);
      }
      props.items.forEach((it, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'sn-suggest-item' + (i === idx ? ' is-active' : '');
        b.setAttribute('role', 'option');
        b.setAttribute('aria-selected', String(i === idx));
        const t = document.createElement('span');
        t.textContent = cfg.label(it);
        b.append(t);
        const h = cfg.hint?.(it);
        if (h) {
          const s = document.createElement('small');
          s.textContent = h;
          b.append(s);
        }
        b.onmousedown = (ev) => { ev.preventDefault(); pick(i); };
        el!.append(b);
      });
      const r = props.clientRect?.();
      if (r) {
        const top = r.bottom + 6;
        el.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 300))}px`;
        // 아래에 자리가 없으면 위로
        if (top + 260 > window.innerHeight && r.top > 280) { el.style.top = ''; el.style.bottom = `${window.innerHeight - r.top + 6}px`; }
        else { el.style.bottom = ''; el.style.top = `${top}px`; }
      }
    };
    return {
      onStart(p) {
        props = p;
        idx = 0;
        el = document.createElement('div');
        el.className = 'sn-suggest';
        el.setAttribute('role', 'listbox');
        document.body.append(el);
        draw();
      },
      onUpdate(p) {
        props = p;
        if (idx >= p.items.length) idx = 0;
        draw();
      },
      onKeyDown({ event }: SuggestionKeyDownProps) {
        const n = props?.items.length ?? 0;
        if (event.key === 'Escape') { el?.remove(); el = null; return true; }
        if (!n) return false;
        if (event.key === 'ArrowDown') { idx = (idx + 1) % n; draw(); return true; }
        if (event.key === 'ArrowUp') { idx = (idx - 1 + n) % n; draw(); return true; }
        if (event.key === 'Enter' || event.key === 'Tab') { pick(idx); return true; }
        return false;
      },
      onExit() {
        el?.remove();
        el = null;
        props = null;
      },
    };
  };
}

// ───────────────────────── 노트 링크 ─────────────────────────

/** 다른 노트를 가리키는 칩. [[ 를 치면 노트를 골라 넣는다. */
export const NoteLink = Node.create<{ rich: RichOptions }>({
  name: NOTE_LINK,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addOptions: () => ({ rich: {} }),
  addAttributes: () => ({
    guid: { default: null, parseHTML: (e) => e.getAttribute('data-guid'), renderHTML: (a) => ({ 'data-guid': a.guid }) },
    title: { default: '', parseHTML: (e) => e.getAttribute('data-title') ?? e.textContent ?? '', renderHTML: (a) => ({ 'data-title': a.title }) },
  }),
  parseHTML: () => [{ tag: 'a[data-note-link]', priority: 100 }],
  renderHTML({ node, HTMLAttributes }) {
    return ['a', mergeAttributes(HTMLAttributes, { 'data-note-link': '', class: 'sn-notelink', href: `#note/${node.attrs.guid ?? ''}` }), node.attrs.title || '제목 없음'];
  },
  renderText: ({ node }) => `[[${node.attrs.title || '제목 없음'}]]`,
  addCommands() {
    return {
      insertNoteLink: (ref) => ({ commands }) => commands.insertContent([{ type: NOTE_LINK, attrs: { guid: ref.guid, title: ref.title } }, { type: 'text', text: ' ' }]),
    };
  },
  addNodeView() {
    const rich = this.options.rich;
    return ({ node }) => {
      const a = document.createElement('a');
      a.className = 'sn-notelink';
      a.setAttribute('data-note-link', '');
      a.contentEditable = 'false';
      const set = (n: PMNode) => {
        a.textContent = n.attrs.title || '제목 없음';
        a.setAttribute('data-guid', n.attrs.guid ?? '');
        a.href = `#note/${n.attrs.guid ?? ''}`;
        a.title = rich.openNote ? '노트 열기' : '';
      };
      set(node);
      a.addEventListener('click', (e) => {
        e.preventDefault();
        const g = a.getAttribute('data-guid');
        if (g) rich.openNote?.(g);
      });
      return {
        dom: a,
        update: (n) => {
          if (n.type.name !== NOTE_LINK) return false;
          set(n);
          return true;
        },
        ignoreMutation: () => true,
      };
    };
  },
  addProseMirrorPlugins() {
    const rich = this.options.rich;
    if (!rich.findNotes) return [];
    return [
      Suggestion<NoteRef>({
        editor: this.editor,
        pluginKey: new PluginKey('noteLinkSuggest'),
        char: '[[',
        allowSpaces: true,
        allowedPrefixes: null,
        items: async ({ query }) => (await rich.findNotes!(query)).slice(0, 8),
        command: ({ editor, range, props }) => {
          editor.chain().focus().insertContentAt(range, [{ type: NOTE_LINK, attrs: { guid: props.guid, title: props.title } }, { type: 'text', text: ' ' }]).run();
        },
        render: popupRender<NoteRef>({ label: (n) => n.title || '제목 없음', hint: (n) => n.hint, empty: (q) => (q ? `'${q}' 노트가 없습니다` : '연결할 노트 제목을 쓰세요') }),
      }),
    ];
  },
});

// ───────────────────────── 콜아웃 ─────────────────────────

/** 아이콘이 붙은 강조 상자. 아이콘을 누르면 종류(알림·팁·주의·위험)가 바뀐다. */
export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes: () => ({
    kind: { default: 'info', parseHTML: (e) => (CALLOUT_KINDS as readonly string[]).includes(e.getAttribute('data-kind') ?? '') ? e.getAttribute('data-kind') : 'info', renderHTML: (a) => ({ 'data-kind': a.kind }) },
  }),
  parseHTML: () => [{ tag: 'div[data-callout]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-callout': '', class: 'sn-callout' }), 0],
  addCommands() {
    return {
      setCallout: (kind = 'info') => ({ commands }) => commands.wrapIn(this.name, { kind }),
      toggleCallout: (kind = 'info') => ({ commands, editor }) => (editor.isActive(this.name) ? commands.lift(this.name) : commands.wrapIn(this.name, { kind })),
    };
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement('div');
      dom.className = 'sn-callout';
      dom.setAttribute('data-callout', '');
      const icon = document.createElement('button');
      icon.type = 'button';
      icon.className = 'sn-callout-icon';
      icon.contentEditable = 'false';
      const body = document.createElement('div');
      body.className = 'sn-callout-body';
      dom.append(icon, body);
      let kind = node.attrs.kind as CalloutKind;
      const set = () => {
        dom.setAttribute('data-kind', kind);
        icon.textContent = CALLOUT_ICON[kind] ?? CALLOUT_ICON.info;
        icon.title = `${CALLOUT_LABEL[kind] ?? '알림'} · 눌러서 종류 바꾸기`;
        icon.setAttribute('aria-label', icon.title);
      };
      set();
      icon.addEventListener('mousedown', (e) => e.preventDefault());
      icon.addEventListener('click', () => {
        if (!editor.isEditable || typeof getPos !== 'function') return;
        const pos = getPos();
        if (pos == null) return;
        const next = CALLOUT_KINDS[(CALLOUT_KINDS.indexOf(kind) + 1) % CALLOUT_KINDS.length];
        editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'kind', next));
      });
      return {
        dom,
        contentDOM: body,
        update: (n) => {
          if (n.type.name !== 'callout') return false;
          kind = n.attrs.kind;
          set();
          return true;
        },
        ignoreMutation: (m) => m.type !== 'selection' && !body.contains(m.target),
      };
    };
  },
});

// ───────────────────────── 목차 ─────────────────────────

export interface Heading {
  level: number;
  text: string;
  pos: number;
}
export function headingsOf(doc: PMNode): Heading[] {
  const out: Heading[] = [];
  doc.descendants((n, pos) => {
    if (n.type.name === 'heading') out.push({ level: Number(n.attrs.level) || 1, text: n.textContent, pos });
    return n.type.name !== 'heading';
  });
  return out;
}

/** 본문 제목들로 만든 목차 (제목을 고치면 바로 바뀐다). 누르면 그 제목으로 간다. */
export const Toc = Node.create({
  name: 'toc',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  parseHTML: () => [{ tag: 'div[data-toc]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-toc': '', class: 'sn-toc' }), '목차'],
  addCommands() {
    // 목차는 atom이라 넣은 뒤 선택이 목차에 남으면 다음 글자가 목차를 덮어쓴다 → 뒤에 빈 문단을 두고 커서를 옮긴다
    return {
      insertToc: () => ({ chain }) => chain().insertContent([{ type: this.name }, { type: 'paragraph' }]).command(({ tr }) => {
        const { $from } = tr.selection;
        if ($from.parent.type.name !== 'paragraph') {
          const after = tr.selection.to;
          const pos = Math.min(after + 1, tr.doc.content.size);
          tr.setSelection(TextSelection.near(tr.doc.resolve(pos)));
        }
        return true;
      }).run(),
    };
  },
  addNodeView() {
    return ({ editor }) => {
      const dom = document.createElement('div');
      dom.className = 'sn-toc';
      dom.setAttribute('data-toc', '');
      dom.contentEditable = 'false';
      let last = '';
      const draw = () => {
        const hs = headingsOf(editor.state.doc);
        const key = JSON.stringify(hs);
        if (key === last) return;
        last = key;
        dom.replaceChildren();
        const head = document.createElement('div');
        head.className = 'sn-toc-head';
        head.textContent = '목차';
        dom.append(head);
        if (!hs.length) {
          const e = document.createElement('div');
          e.className = 'sn-toc-empty';
          e.textContent = '제목(큰·중간·작은 제목)을 넣으면 여기에 목차가 생깁니다.';
          dom.append(e);
          return;
        }
        const min = Math.min(...hs.map((h) => h.level));
        for (const h of hs) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'sn-toc-item';
          b.style.paddingLeft = `${(h.level - min) * 16 + 4}px`;
          b.textContent = h.text || '(빈 제목)';
          b.addEventListener('mousedown', (e) => e.preventDefault());
          b.addEventListener('click', () => {
            const target = headingsOf(editor.state.doc).find((x) => x.text === h.text && x.level === h.level) ?? h;
            const el = editor.view.nodeDOM(target.pos) as HTMLElement | null;
            el?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
          });
          dom.append(b);
        }
      };
      draw();
      editor.on('update', draw);
      return {
        dom,
        update: (n) => n.type.name === 'toc',
        ignoreMutation: () => true,
        destroy: () => { editor.off('update', draw); },
      };
    };
  },
});

// ───────────────────────── 기본 입력 창 (휴대폰 편집기 등) ─────────────────────────

/** 화면 위에 뜨는 간단한 입력 창 (window.prompt가 안 되는 곳에서도 동작) */
export function domPrompt(title: string, initial: string, hint?: string): Promise<string | null> {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'sn-dprompt';
    const box = document.createElement('form');
    const h = document.createElement('div');
    h.className = 'sn-dprompt-title';
    h.textContent = title;
    const input = document.createElement('textarea');
    input.value = initial;
    input.rows = 3;
    input.spellcheck = false;
    const small = document.createElement('div');
    small.className = 'sn-dprompt-hint';
    small.textContent = hint ?? '';
    const row = document.createElement('div');
    row.className = 'sn-dprompt-row';
    const cancel = Object.assign(document.createElement('button'), { type: 'button', textContent: '취소' });
    const ok = Object.assign(document.createElement('button'), { type: 'submit', textContent: '확인' });
    ok.className = 'is-primary';
    row.append(cancel, ok);
    box.append(h, input, small, row);
    back.append(box);
    document.body.append(back);
    input.focus();
    const done = (v: string | null) => { back.remove(); resolve(v); };
    cancel.onclick = () => done(null);
    back.onmousedown = (e) => { if (e.target === back) done(null); };
    input.onkeydown = (e) => {
      if (e.key === 'Escape') done(null);
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); done(input.value); }
    };
    box.onsubmit = (e) => { e.preventDefault(); done(input.value); };
  });
}

const MATH_HINT = 'LaTeX로 씁니다. 예: x^2 + y^2 = r^2, \\frac{a}{b}, \\sqrt{x}, \\sum_{i=1}^n i';

/** 수식 넣기 (고른 글이 있으면 그것을 수식으로) */
export async function insertMath(editor: Editor, block: boolean, rich: RichOptions = {}) {
  const { from, to } = editor.state.selection;
  const sel = from < to ? editor.state.doc.textBetween(from, to, ' ') : '';
  const latex = await (rich.editMath ?? ((l: string, b: boolean) => domPrompt(b ? '수식 블록' : '수식', l, MATH_HINT)))(sel, block);
  if (latex == null || !latex.trim()) return;
  const chain = editor.chain().focus();
  if (sel) chain.deleteRange({ from, to });
  if (block) chain.insertBlockMath({ latex: latex.trim() }).run();
  else chain.insertInlineMath({ latex: latex.trim() }).run();
}

// ───────────────────────── 글 암호화 ─────────────────────────

/** 비밀번호 입력 창 (confirm이면 두 번, hint면 힌트 칸) */
export function passwordPrompt(o: { title: string; message?: string; confirm?: boolean; hint?: boolean; error?: string }): Promise<{ password: string; hint: string } | null> {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'sn-dprompt';
    const box = document.createElement('form');
    const h = document.createElement('div');
    h.className = 'sn-dprompt-title';
    h.textContent = o.title;
    box.append(h);
    if (o.message) {
      const m = document.createElement('div');
      m.className = 'sn-dprompt-hint';
      m.style.marginBottom = '8px';
      m.textContent = o.message;
      box.append(m);
    }
    const field = (ph: string, type = 'password') => {
      const i = document.createElement('input');
      i.type = type;
      i.placeholder = ph;
      i.setAttribute('aria-label', ph);
      i.className = 'sn-dprompt-input';
      i.autocomplete = type === 'password' ? 'new-password' : 'off';
      box.append(i);
      return i;
    };
    const pw = field('비밀번호');
    const pw2 = o.confirm ? field('비밀번호 다시') : null;
    const hint = o.hint ? field('힌트 (선택, 암호화되지 않음)', 'text') : null;
    const err = document.createElement('div');
    err.className = 'sn-dprompt-error';
    err.setAttribute('role', 'alert');
    err.textContent = o.error ?? '';
    box.append(err);
    const row = document.createElement('div');
    row.className = 'sn-dprompt-row';
    const cancel = Object.assign(document.createElement('button'), { type: 'button', textContent: '취소' });
    const ok = Object.assign(document.createElement('button'), { type: 'submit', textContent: '확인' });
    ok.className = 'is-primary';
    row.append(cancel, ok);
    box.append(row);
    back.append(box);
    document.body.append(back);
    pw.focus();
    const done = (v: { password: string; hint: string } | null) => { back.remove(); resolve(v); };
    cancel.onclick = () => done(null);
    back.onmousedown = (e) => { if (e.target === back) done(null); };
    box.onkeydown = (e) => { if (e.key === 'Escape') done(null); };
    box.onsubmit = (e) => {
      e.preventDefault();
      if (!pw.value) { err.textContent = '비밀번호를 넣어 주세요.'; return; }
      if (pw2 && pw.value !== pw2.value) { err.textContent = '두 비밀번호가 다릅니다.'; return; }
      done({ password: pw.value, hint: hint?.value.trim() ?? '' });
    };
  });
}

/** 고른 글을 비밀번호로 암호화해 잠긴 칸으로 바꾼다 */
export async function encryptSelection(editor: Editor): Promise<boolean> {
  const { from, to, empty } = editor.state.selection;
  if (empty) return false;
  const r = await passwordPrompt({ title: '고른 글 암호화', message: '이 비밀번호를 잊으면 아무도(서버 관리자도) 풀 수 없습니다. 이미 서버에 저장된 노트 기록(이전 판)에는 암호화 전 글이 남아 있을 수 있으니, 처음부터 비밀인 글은 새 노트에 바로 암호화해 넣으세요.', confirm: true, hint: true });
  if (!r) return false;
  const div = document.createElement('div');
  div.append(DOMSerializer.fromSchema(editor.schema).serializeFragment(editor.state.doc.slice(from, to).content));
  const sealed = await seal(div.innerHTML, r.password, r.hint);
  return editor.chain().focus().insertContentAt({ from, to }, { type: 'encrypted', attrs: { salt: sealed.salt, iv: sealed.iv, data: sealed.data, hint: sealed.hint } }).run();
}

/** 푼 HTML을 이 편집기 스키마로만 읽어 다시 그린다 (암호문에 무엇이 들었든 스크립트가 끼지 않게) */
function safeFragment(editor: Editor, html: string) {
  // DOMParser 문서는 그림을 불러오거나 on* 속성을 실행하지 않는다 (createElement + innerHTML은 img onerror가 돈다)
  const doc = new window.DOMParser().parseFromString(html, 'text/html');
  return PMDOMParser.fromSchema(editor.schema).parseSlice(doc.body).content;
}

function showDecrypted(editor: Editor, html: string, onRestore: (() => void) | null) {
  const back = document.createElement('div');
  back.className = 'sn-dprompt';
  const box = document.createElement('div');
  box.className = 'sn-decrypted';
  const h = document.createElement('div');
  h.className = 'sn-dprompt-title';
  h.textContent = '🔓 푼 글';
  const body = document.createElement('div');
  body.className = 'sn-prose sn-decrypted-body';
  body.append(DOMSerializer.fromSchema(editor.schema).serializeFragment(safeFragment(editor, html)));
  const row = document.createElement('div');
  row.className = 'sn-dprompt-row';
  const close = Object.assign(document.createElement('button'), { type: 'button', textContent: '닫기' });
  row.append(close);
  if (onRestore) {
    const restore = Object.assign(document.createElement('button'), { type: 'button', textContent: '암호 풀어 두기' });
    restore.title = '이 자리에 원래 글로 되돌립니다 (다시 잠그려면 다시 암호화)';
    restore.onclick = () => { back.remove(); onRestore(); };
    row.prepend(restore);
  }
  box.append(h, body, row);
  back.append(box);
  document.body.append(back);
  close.focus();
  close.onclick = () => back.remove();
  back.onmousedown = (e) => { if (e.target === back) back.remove(); };
  box.onkeydown = (e) => { if (e.key === 'Escape') back.remove(); };
  box.tabIndex = -1;
}

/** 잠긴 칸: 누르면 비밀번호를 물어 보여 주고, 원하면 그 자리에 풀어 둔다 */
export const Encrypted = Node.create({
  name: 'encrypted',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => ({
    salt: { default: '', parseHTML: (e) => e.getAttribute('data-salt') ?? '', renderHTML: (a) => ({ 'data-salt': a.salt }) },
    iv: { default: '', parseHTML: (e) => e.getAttribute('data-iv') ?? '', renderHTML: (a) => ({ 'data-iv': a.iv }) },
    data: { default: '', parseHTML: (e) => e.getAttribute('data-cipher') ?? '', renderHTML: (a) => ({ 'data-cipher': a.data }) },
    hint: { default: '', parseHTML: (e) => e.getAttribute('data-hint') ?? '', renderHTML: (a) => ({ 'data-hint': a.hint }) },
  }),
  parseHTML: () => [{ tag: 'div[data-encrypted]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-encrypted': '', class: 'sn-encrypted' }), '🔒 암호화된 글'],
  renderText: () => '[암호화된 글]',
  addCommands() {
    return { setEncrypted: (attrs) => ({ commands }) => commands.insertContent({ type: this.name, attrs }) };
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement('div');
      dom.className = 'sn-encrypted';
      dom.setAttribute('data-encrypted', '');
      dom.contentEditable = 'false';
      let cur = node;
      const draw = () => {
        dom.replaceChildren();
        const lock = document.createElement('span');
        lock.className = 'sn-encrypted-icon';
        lock.textContent = '🔒';
        const t = document.createElement('span');
        t.className = 'sn-encrypted-text';
        t.textContent = '암호화된 글';
        const hint = document.createElement('small');
        hint.textContent = cur.attrs.hint ? `힌트: ${cur.attrs.hint}` : '';
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'sn-encrypted-btn';
        b.textContent = '풀기';
        b.onmousedown = (e) => e.preventDefault();
        b.onclick = () => void open();
        dom.append(lock, t, hint, b);
      };
      const open = async (error?: string): Promise<void> => {
        const r = await passwordPrompt({ title: '암호화된 글 풀기', message: cur.attrs.hint ? `힌트: ${cur.attrs.hint}` : undefined, error });
        if (!r) return;
        const html = await unseal({ salt: cur.attrs.salt, iv: cur.attrs.iv, data: cur.attrs.data }, r.password);
        if (html == null) return open('비밀번호가 맞지 않습니다.');
        const restore = editor.isEditable && typeof getPos === 'function'
          ? () => {
              const pos = getPos();
              if (pos == null) return;
              editor.chain().focus().insertContentAt({ from: pos, to: pos + cur.nodeSize }, safeFragment(editor, html).toJSON()).run();
            }
          : null;
        showDecrypted(editor, html, restore);
      };
      draw();
      dom.addEventListener('dblclick', () => void open());
      return {
        dom,
        update: (n) => {
          if (n.type.name !== 'encrypted') return false;
          cur = n;
          draw();
          return true;
        },
        ignoreMutation: () => true,
      };
    };
  },
});

// ───────────────────────── 모아서 ─────────────────────────

/** 노트 본문에 더하는 확장 목록. 내 노트·공유 노트·링크 페이지·휴대폰 편집기가 같은 모양을 쓴다(빠지면 그 요소가 지워진다). */
export function richExtensions(rich: RichOptions = {}) {
  const ref: { editor: Editor | null } = { editor: null };
  const edit = (block: boolean) => async (node: PMNode, pos: number) => {
    const ed = ref.editor;
    if (!ed || !ed.isEditable) return;
    const latex = await (rich.editMath ?? ((l: string, b: boolean) => domPrompt(b ? '수식 블록' : '수식', l, MATH_HINT)))(String(node.attrs.latex ?? ''), block);
    if (latex == null) return;
    if (!latex.trim()) ed.chain().focus()[block ? 'deleteBlockMath' : 'deleteInlineMath']({ pos }).run();
    else ed.chain().focus()[block ? 'updateBlockMath' : 'updateInlineMath']({ latex: latex.trim(), pos }).run();
  };
  return [
    Extension.create({ name: 'richRef', onCreate() { ref.editor = this.editor; } }),
    NoteLink.configure({ rich }),
    Mention.configure({
      HTMLAttributes: { class: 'sn-mention' },
      renderText: ({ node }) => `@${node.attrs.label ?? node.attrs.id}`,
      renderHTML: ({ options, node }) => ['span', mergeAttributes({ 'data-type': 'mention' }, options.HTMLAttributes, { title: node.attrs.id ?? '' }), `@${node.attrs.label ?? node.attrs.id}`],
      suggestion: {
        char: '@',
        pluginKey: new PluginKey('mentionSuggest'),
        items: async ({ query }) => (rich.findPeople ? (await rich.findPeople(query)).slice(0, 8) : []),
        command: ({ editor, range, props }) => {
          const p = props as unknown as Person;
          editor.chain().focus().insertContentAt(range, [{ type: 'mention', attrs: { id: p.email, label: p.label } }, { type: 'text', text: ' ' }]).run();
          rich.onMention?.(p);
        },
        render: popupRender<Person>({ label: (p) => p.label, hint: (p) => p.hint ?? p.email, empty: () => rich.peopleEmpty ?? '언급할 수 있는 사람이 없습니다' }) as never,
        allow: () => !!rich.findPeople,
      },
    }),
    Details.configure({
      persist: true,
      HTMLAttributes: { class: 'sn-details' },
      renderToggleButton: ({ element, isOpen }) => { element.setAttribute('aria-label', isOpen ? '접기' : '펼치기'); element.title = isOpen ? '접기' : '펼치기'; },
    }),
    DetailsSummary,
    DetailsContent,
    Callout,
    Toc,
    Encrypted,
    NoteTask.configure({ renderTask: rich.renderTask, openTask: rich.openTask, toggleTask: rich.toggleTask }),
    Mermaid,
    TableTools,
    TableResize,
    ...formatExtensions(),
    Mathematics.configure({
      katexOptions: { throwOnError: false },
      inlineOptions: { onClick: edit(false) },
      blockOptions: { onClick: edit(true) },
    }),
    ...extraExtensions(rich),
  ];
}

/** 토글 넣기 (고른 문단을 토글 안으로) */
export function insertToggle(editor: Editor) {
  return editor.chain().focus().setDetails().run() || editor.chain().focus().insertContent({ type: 'details', content: [{ type: 'detailsSummary' }, { type: 'detailsContent', content: [{ type: 'paragraph' }] }] }).run();
}
