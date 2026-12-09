/**
 * Mermaid 도표 블록. 글(code)로 흐름도·순서도·간트 등을 쓰면 그림이 된다.
 * 그린 SVG는 svg 속성에 같이 저장해, 그리기 도구가 없는 곳(휴대폰 오프라인·인쇄·내보내기)에서도 그림이 보인다.
 * 그림은 <img>(data: 주소)로만 보여 주므로, 남이 만든 노트의 svg 속성에 무엇이 있든 스크립트는 돌지 않는다.
 */
import { Node, mergeAttributes, type Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { mermaidAvailable, renderMermaid } from './mermaidRender';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    mermaid: { insertMermaid: (code?: string) => ReturnType };
  }
}

export const MERMAID_SAMPLES: { label: string; code: string }[] = [
  { label: '흐름도', code: 'flowchart TD\n  A[시작] --> B{조건}\n  B -- 예 --> C[처리]\n  B -- 아니오 --> D[끝]\n  C --> D' },
  { label: '순서도', code: 'sequenceDiagram\n  사용자->>앱: 노트 저장\n  앱->>서버: 동기화\n  서버-->>앱: 완료' },
  { label: '간트', code: 'gantt\n  title 일정\n  dateFormat YYYY-MM-DD\n  section 준비\n  자료 조사 :a1, 2026-01-05, 5d\n  초안 작성 :after a1, 4d' },
  { label: '마인드맵', code: 'mindmap\n  root((주제))\n    생각 1\n      세부\n    생각 2' },
  { label: '원형', code: 'pie title 시간 쓰기\n  "일" : 50\n  "공부" : 30\n  "운동" : 20' },
  { label: '상태', code: 'stateDiagram-v2\n  [*] --> 할일\n  할일 --> 진행중\n  진행중 --> 끝\n  끝 --> [*]' },
];

const DEFAULT_CODE = MERMAID_SAMPLES[0].code;

export function svgDataUrl(svg: string): string {
  const bytes = new TextEncoder().encode(svg);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/svg+xml;base64,${btoa(bin)}`;
}

/** 오류 글에서 앞 몇 줄만 */
function shortError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m.split('\n').slice(0, 4).join('\n') || '그릴 수 없는 글입니다.';
}

/** 도표 고치기 창: 왼쪽 글, 오른쪽 미리보기. 저장하면 {code, svg} (svg는 못 그렸으면 '') */
export function editMermaidDialog(initial: string): Promise<{ code: string; svg: string } | null> {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'sn-dprompt';
    const box = document.createElement('form');
    box.className = 'sn-mmd-dialog';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', '도표 고치기');
    const h = document.createElement('div');
    h.className = 'sn-dprompt-title';
    h.textContent = '도표 (Mermaid)';
    const samples = document.createElement('div');
    samples.className = 'sn-mmd-samples';
    const lab = document.createElement('span');
    lab.textContent = '예시:';
    samples.append(lab);
    const area = document.createElement('div');
    area.className = 'sn-mmd-area';
    const input = document.createElement('textarea');
    input.value = initial;
    input.spellcheck = false;
    input.setAttribute('aria-label', '도표 글');
    const preview = document.createElement('div');
    preview.className = 'sn-mmd-preview';
    preview.setAttribute('aria-label', '미리보기');
    area.append(input, preview);
    for (const s of MERMAID_SAMPLES) {
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: s.label });
      b.onclick = () => { input.value = s.code; void draw(); input.focus(); };
      samples.append(b);
    }
    const small = document.createElement('div');
    small.className = 'sn-dprompt-hint';
    small.textContent = 'Ctrl+Enter(⌘+Enter)로 저장 · 문법: mermaid.js.org';
    const row = document.createElement('div');
    row.className = 'sn-dprompt-row';
    const cancel = Object.assign(document.createElement('button'), { type: 'button', textContent: '취소' });
    const ok = Object.assign(document.createElement('button'), { type: 'submit', textContent: '저장' });
    ok.className = 'is-primary';
    row.append(cancel, ok);
    box.append(h, samples, area, small, row);
    back.append(box);
    document.body.append(back);
    input.focus();

    let svg = '';
    let ver = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const draw = async () => {
      const v = ++ver;
      const code = input.value.trim();
      if (!code) { svg = ''; preview.replaceChildren(); return; }
      if (!mermaidAvailable()) {
        svg = '';
        preview.textContent = '서버에 연결하면 여기서 그림을 볼 수 있습니다. 글은 그대로 저장되고 다른 기기에서 그려집니다.';
        preview.className = 'sn-mmd-preview is-note';
        return;
      }
      try {
        const out = await renderMermaid(code);
        if (v !== ver) return;
        svg = out;
        const img = document.createElement('img');
        img.src = svgDataUrl(out);
        img.alt = '도표 미리보기';
        preview.className = 'sn-mmd-preview';
        preview.replaceChildren(img);
      } catch (e) {
        if (v !== ver) return;
        svg = '';
        preview.className = 'sn-mmd-preview is-error';
        preview.textContent = shortError(e);
      }
    };
    void draw();
    input.oninput = () => { clearTimeout(timer); timer = setTimeout(() => void draw(), 300); };

    const done = (v: { code: string; svg: string } | null) => { clearTimeout(timer); back.remove(); resolve(v); };
    const save = async () => {
      clearTimeout(timer);
      await draw();
      done({ code: input.value.trim(), svg });
    };
    cancel.onclick = () => done(null);
    back.onmousedown = (e) => { if (e.target === back) done(null); };
    box.onkeydown = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); done(null); }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void save(); }
    };
    box.onsubmit = (e) => { e.preventDefault(); void save(); };
  });
}

async function editAt(editor: Editor, pos: number) {
  const node = editor.state.doc.nodeAt(pos);
  if (!node || node.type.name !== 'mermaid') return;
  const r = await editMermaidDialog(String(node.attrs.code ?? ''));
  if (!r) return;
  const now = editor.state.doc.nodeAt(pos);
  if (!now || now.type.name !== 'mermaid') return;
  if (!r.code) {
    editor.chain().focus().deleteRange({ from: pos, to: pos + now.nodeSize }).run();
    return;
  }
  // 못 그렸으면(오프라인 휴대폰 등) 글만 바꾸고 예전 그림은 지운다(틀린 그림을 남기지 않게)
  editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...now.attrs, code: r.code, svg: r.svg }));
}

export const Mermaid = Node.create({
  name: 'mermaid',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => ({
    code: { default: '', parseHTML: (e) => e.getAttribute('data-code') ?? e.textContent ?? '', renderHTML: (a) => ({ 'data-code': a.code }) },
    svg: { default: '', parseHTML: (e) => e.getAttribute('data-svg') ?? '', renderHTML: (a) => (a.svg ? { 'data-svg': a.svg } : {}) },
  }),
  parseHTML: () => [{ tag: 'div[data-mermaid]' }],
  renderHTML: ({ node, HTMLAttributes }) => {
    const attrs = mergeAttributes(HTMLAttributes, { 'data-mermaid': '', class: 'sn-mermaid' });
    return node.attrs.svg
      ? ['div', attrs, ['img', { src: svgDataUrl(String(node.attrs.svg)), alt: '도표' }]]
      : ['div', attrs, ['pre', {}, String(node.attrs.code ?? '')]];
  },
  renderText: ({ node }) => String(node.attrs.code ?? ''),
  addCommands() {
    return {
      insertMermaid: (code = DEFAULT_CODE) => ({ chain, editor }) => {
        const ok = chain().insertContent([{ type: this.name, attrs: { code } }, { type: 'paragraph' }]).command(({ tr }) => {
          // 넣은 도표 바로 뒤 빈 문단으로 커서 (atom이 선택된 채면 다음 글자가 덮어쓴다)
          const { $from } = tr.selection;
          if ($from.parent.type.name !== 'paragraph') tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(tr.selection.to + 1, tr.doc.content.size))));
          return true;
        }).run();
        if (ok) {
          // 넣는 일이 끝난 뒤(바깥 chain이 반영된 뒤) 커서 바로 앞 도표를 찾아 고치기 창을 연다
          setTimeout(() => {
            let found = -1;
            const head = editor.state.selection.from;
            editor.state.doc.nodesBetween(0, head, (n, p) => { if (n.type.name === 'mermaid') found = p; });
            if (found >= 0) void editAt(editor, found);
          }, 0);
        }
        return ok;
      },
    };
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement('div');
      dom.className = 'sn-mermaid';
      dom.setAttribute('data-mermaid', '');
      dom.contentEditable = 'false';
      let cur = node;
      let ver = 0;
      const edit = () => {
        if (!editor.isEditable || typeof getPos !== 'function') return;
        const p = getPos();
        if (p != null) void editAt(editor, p);
      };
      const draw = () => {
        const v = ++ver;
        dom.replaceChildren();
        const code = String(cur.attrs.code ?? '');
        const svg = String(cur.attrs.svg ?? '');
        const show = (s: string) => {
          const img = document.createElement('img');
          img.src = svgDataUrl(s);
          img.alt = '도표';
          img.draggable = false;
          dom.append(img);
        };
        if (svg) show(svg);
        else if (!code) {
          const e = document.createElement('div');
          e.className = 'sn-mermaid-empty';
          e.textContent = '빈 도표 · 눌러서 쓰기';
          dom.append(e);
        } else {
          const pre = document.createElement('pre');
          pre.className = 'sn-mermaid-code';
          pre.textContent = code;
          dom.append(pre);
          if (mermaidAvailable()) {
            renderMermaid(code).then((s) => {
              if (v !== ver) return;
              dom.replaceChildren();
              show(s);
              // 글만 있던 도표(가져온 노트·오프라인 휴대폰에서 고친 것)는 그린 그림을 저장해 둔다
              if (editor.isEditable && typeof getPos === 'function') {
                const p = getPos();
                const n = p == null ? null : editor.state.doc.nodeAt(p);
                if (p != null && n?.type.name === 'mermaid' && n.attrs.code === code && !n.attrs.svg) {
                  editor.view.dispatch(editor.state.tr.setNodeAttribute(p, 'svg', s).setMeta('addToHistory', false));
                }
              }
            }).catch((e) => {
              if (v !== ver) return;
              const err = document.createElement('div');
              err.className = 'sn-mermaid-error';
              err.textContent = `도표를 그리지 못했습니다: ${shortError(e)}`;
              dom.append(err);
            });
          }
        }
        if (editor.isEditable) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'sn-mermaid-edit';
          b.textContent = '고치기';
          b.setAttribute('aria-label', '도표 고치기');
          b.onmousedown = (e) => e.preventDefault();
          b.onclick = edit;
          dom.append(b);
        }
      };
      draw();
      dom.addEventListener('dblclick', edit);
      return {
        dom,
        update: (n) => {
          if (n.type.name !== 'mermaid') return false;
          if (n.attrs.code === cur.attrs.code && n.attrs.svg === cur.attrs.svg) { cur = n; return true; }
          cur = n;
          draw();
          return true;
        },
        ignoreMutation: () => true,
      };
    };
  },
});
