/**
 * 글자 서식 확장 (Evernote 편집 툴바의 글자색·형광펜·정렬·위/아래 첨자·페이지 나누기).
 * DOM만 쓰므로 휴대폰 WebView 편집기(mobile/editor)도 editorKit을 거쳐 같은 확장을 쓴다 — 빠지면 그 서식이 지워진다.
 */
import { Extension, Node, mergeAttributes } from '@tiptap/core';
import { TextStyle, Color, FontFamily, FontSize } from '@tiptap/extension-text-style';
import Highlight from '@tiptap/extension-highlight';
import TextAlign from '@tiptap/extension-text-align';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    pageBreak: { setPageBreak: () => ReturnType };
  }
}

/** 글자색 (라이트·다크 둘 다에서 읽히는 중간 밝기) */
export const TEXT_COLORS: { name: string; value: string | null }[] = [
  { name: '자동', value: null },
  // 1줄: 회색 계열 · 보라 · 자홍
  { name: '밝은 회색', value: '#b8bcc2' },
  { name: '회색', value: '#8a8f98' },
  { name: '진회색', value: '#5f646b' },
  { name: '더 진한 회색', value: '#3c4046' },
  { name: '검정', value: '#111111' },
  { name: '보라', value: '#8b5cf6' },
  { name: '자홍', value: '#d6409f' },
  // 2줄: 빨강 · 주황 · 노랑 · 초록 · 청록 · 하늘 · 파랑
  { name: '빨강', value: '#e5484d' },
  { name: '주황', value: '#f2673f' },
  { name: '노랑', value: '#d4a106' },
  { name: '초록', value: '#2f9e5b' },
  { name: '청록', value: '#2fa4b8' },
  { name: '하늘', value: '#3ba7e5' },
  { name: '파랑', value: '#3b7ddd' },
];

/** 형광펜 — 파스텔·선명 두 묶음 (Evernote 11 형광펜 팔레트처럼) */
export const HIGHLIGHTS: { name: string; group: '파스텔' | '선명'; value: string }[] = [
  { name: '노랑', group: '파스텔', value: '#fff3a3' },
  { name: '주황', group: '파스텔', value: '#ffe2c2' },
  { name: '빨강', group: '파스텔', value: '#ffd6d6' },
  { name: '초록', group: '파스텔', value: '#d7f5dd' },
  { name: '파랑', group: '파스텔', value: '#d6e8ff' },
  { name: '보라', group: '파스텔', value: '#eadcff' },
  { name: '노랑', group: '선명', value: '#ffe14d' },
  { name: '주황', group: '선명', value: '#ffb366' },
  { name: '빨강', group: '선명', value: '#ff8a8a' },
  { name: '초록', group: '선명', value: '#7ee08f' },
  { name: '파랑', group: '선명', value: '#8cc4ff' },
  { name: '보라', group: '선명', value: '#c7a6ff' },
];

export { safeColor } from '../core/color';
import { safeColor, safeFont, safeSize } from '../core/color';

/** 글꼴 (Evernote 툴바 글꼴 메뉴와 같은 여섯 가지). value null = 기본(산세리프) */
export const FONTS: { name: string; value: string | null }[] = [
  { name: '산세리프', value: null },
  { name: '세리프', value: '"Noto Serif KR", "Nanum Myeongjo", Georgia, serif' },
  { name: '슬랩 세리프', value: '"Roboto Slab", Rockwell, "Courier New", serif' },
  { name: '고정폭', value: 'ui-monospace, Menlo, Consolas, monospace' },
  { name: '필기체', value: '"Brush Script MT", "Segoe Script", cursive' },
  { name: '손글씨', value: '"Nanum Pen Script", "Comic Sans MS", "Bradley Hand", cursive' },
];

/** 글자 크기 메뉴 (px). 16 = 기본 */
export const FONT_SIZES = [8, 9, 10, 12, 14, 15, 16, 18, 20, 24, 30, 36, 48, 64, 72, 96];
export const DEFAULT_FONT_SIZE = 16;

/** 페이지 나누기 — 인쇄·PDF에서 여기서 다음 쪽으로 넘어간다 */
export const PageBreak = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  parseHTML: () => [{ tag: 'div[data-page-break]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-page-break': '', class: 'sn-pagebreak', contenteditable: 'false' }), ['span', {}, '페이지 나누기']],
  renderText: () => '\n',
  addCommands() {
    return {
      setPageBreak: () => ({ chain }) => chain().insertContent([{ type: this.name }, { type: 'paragraph' }]).run(),
    };
  },
});

type Json = { type?: string; attrs?: Record<string, unknown>; content?: Json[]; [k: string]: unknown };

/** 정렬을 안 한 문단·제목에서 textAlign: null 을 뺀다 — 예전 노트와 JSON이 같아야 열기만 해도 '바뀜'으로 보이지 않는다 */
export function cleanAlign<T>(doc: T): T {
  const walk = (n: Json): Json => {
    let out = n;
    if (n.attrs && 'textAlign' in n.attrs && n.attrs.textAlign == null) {
      const { textAlign: _t, ...rest } = n.attrs;
      out = { ...n };
      if (Object.keys(rest).length) out.attrs = rest;
      else delete out.attrs;
    }
    if (Array.isArray(n.marks)) {
      const ms = (n.marks as Json[]).map((m) => {
        if (m.type !== 'textStyle' || !m.attrs) return m;
        const a = Object.fromEntries(Object.entries(m.attrs).filter(([, v]) => v != null));
        return Object.keys(a).length === Object.keys(m.attrs).length ? m : { ...m, attrs: a };
      });
      if (ms.some((x, i) => x !== (n.marks as Json[])[i])) out = { ...out, marks: ms };
    }
    if (Array.isArray(n.content)) {
      const c = n.content.map(walk);
      if (c.some((x, i) => x !== n.content![i])) out = { ...out, content: c };
    }
    return out;
  };
  return doc && typeof doc === 'object' ? (walk(doc as Json) as T) : doc;
}

/** editor.getJSON()이 늘 cleanAlign을 거치게 한다 (웹·휴대폰·템플릿 편집기가 모두 이 확장 목록을 쓴다) */
const CleanJson = Extension.create({
  name: 'cleanAlignJson',
  onBeforeCreate() {
    const ed = this.editor;
    const orig = ed.getJSON.bind(ed);
    ed.getJSON = () => cleanAlign(orig());
  },
});

/**
 * 글자색·글꼴·크기 값은 공유 편집자가 JSON에 아무 값이나 넣을 수 있으니, 읽을 때와 그릴 때 모두 거른다
 * (거른 값이 없으면 style을 만들지 않는다).
 */
const SAFE: Record<string, (v: unknown) => string | null> = { color: safeColor, fontFamily: safeFont, fontSize: safeSize };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function safeStyle<T extends { extend: (c: any) => T }>(ext: T): T {
  return ext.extend({
    addGlobalAttributes() {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const base = ((this as any).parent?.() ?? []) as { types: string[]; attributes: Record<string, any> }[];
      return base.map((g) => ({
        ...g,
        attributes: Object.fromEntries(Object.entries(g.attributes).map(([k, a]) => {
          const f = SAFE[k];
          if (!f) return [k, a];
          return [k, {
            ...a,
            parseHTML: (el: HTMLElement) => f(a.parseHTML ? a.parseHTML(el) : null),
            renderHTML: (attrs: Record<string, unknown>) => {
              const v = f(attrs[k]);
              return v && a.renderHTML ? a.renderHTML({ ...attrs, [k]: v }) : {};
            },
          }];
        })),
      }));
    },
  });
}

export function formatExtensions() {
  return [
    TextStyle,
    safeStyle(Color).configure({ types: ['textStyle'] }),
    safeStyle(FontFamily).configure({ types: ['textStyle'] }),
    safeStyle(FontSize).configure({ types: ['textStyle'] }),
    Highlight.configure({ multicolor: true }),
    TextAlign.configure({ types: ['heading', 'paragraph'], alignments: ['left', 'center', 'right', 'justify'] }),
    // Mod+,는 설정 창 단축키라 아래 첨자 키는 뺀다 (서식 막대에서는 그대로)
    Subscript.extend({ addKeyboardShortcuts: () => ({}) }),
    Superscript,
    PageBreak,
    CleanJson,
  ];
}
