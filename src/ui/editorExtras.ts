/**
 * 편집기 작은 도구들 (웹·데스크톱·휴대폰 편집기 공용, DOM만):
 * - = 계산: '=12*3' 처럼 쓰면 답을 제안하고 Enter로 '12*3 = 36' 을 넣는다
 * - :이모지: ':웃' 처럼 쓰면 이모지 목록
 * - #태그: 본문에서 '#여행' 을 고르면 글은 지우고 노트에 태그를 붙인다
 * - 링크 카드: 주소의 제목·설명·그림을 카드로 (보기 방식: 글/카드)
 */
import { Extension, Node, mergeAttributes, type Editor } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import Suggestion from '@tiptap/suggestion';
import { calculate, formatResult } from '../core/calc';
import { searchEmoji } from '../core/emoji';
import { popupRender, type RichOptions } from './editorKit';

export interface LinkPreview {
  url: string;
  title: string;
  description: string;
  image: string;
  site: string;
}

/** 편집기 도구에 넘기는 것 (RichOptions에 더해짐) */
export interface ExtraOptions {
  /** :이모지 제안 (기본 켬) */
  emoji?: boolean;
  /** = 계산 제안 (기본 켬) */
  inlineCalc?: boolean;
  /** # 뒤 글로 태그 찾기 (없으면 #태그를 끈다) */
  findTags?(query: string): Promise<string[]> | string[];
  /** 고른 태그를 이 노트에 붙이기 */
  addTag?(name: string): void;
  /** 링크 카드용 미리보기 (없으면 카드 만들기를 끈다) */
  linkPreview?(url: string): Promise<LinkPreview>;
  /** 링크 카드를 눌렀을 때 (없으면 새 창) */
  openUrl?(url: string): void;
}

const Calc = (rich: RichOptions) =>
  Extension.create({
    name: 'inlineCalc',
    addProseMirrorPlugins() {
      return [
        Suggestion<{ expr: string; value: string }>({
          editor: this.editor,
          char: '=',
          pluginKey: new PluginKey('calcSuggest'),
          allowSpaces: true,
          allowedPrefixes: null,
          items: ({ query }) => {
            if (rich.inlineCalc === false) return [];
            const expr = query.trim();
            const v = calculate(expr);
            return v == null ? [] : [{ expr, value: formatResult(v) }];
          },
          command: ({ editor, range, props }) => {
            editor.chain().focus().insertContentAt(range, `${props.expr} = ${props.value}`).run();
          },
          render: popupRender<{ expr: string; value: string }>({ label: (i) => `= ${i.value}`, hint: () => 'Enter로 넣기', empty: () => '' }) as never,
        }),
      ];
    },
  });

const Emoji = (rich: RichOptions) => Extension.create({
  name: 'emojiSuggest',
  addProseMirrorPlugins() {
    return [
      Suggestion<{ char: string; name: string }>({
        editor: this.editor,
        char: ':',
        pluginKey: new PluginKey('emojiSuggest'),
        items: ({ query }) => (query.length && rich.emoji !== false ? searchEmoji(query) : []),
        command: ({ editor, range, props }) => {
          editor.chain().focus().insertContentAt(range, props.char).run();
        },
        render: popupRender<{ char: string; name: string }>({ label: (i) => `${i.char}  ${i.name}`, empty: () => '' }) as never,
      }),
    ];
  },
});

const HashTag = (rich: RichOptions) =>
  Extension.create({
    name: 'hashTag',
    addProseMirrorPlugins() {
      return [
        Suggestion<{ name: string; isNew: boolean }>({
          editor: this.editor,
          char: '#',
          pluginKey: new PluginKey('hashTagSuggest'),
          allow: () => !!rich.addTag && this.editor.isEditable,
          items: async ({ query }) => {
            const q = query.trim();
            if (!rich.findTags || !q) return [];
            const found = (await rich.findTags(q)).slice(0, 7).map((name) => ({ name, isNew: false }));
            if (q && !found.some((f) => f.name.toLowerCase() === q.toLowerCase()) && !q.includes(',')) found.push({ name: q, isNew: true });
            return found;
          },
          command: ({ editor, range, props }) => {
            editor.chain().focus().deleteRange(range).run();
            rich.addTag?.(props.name);
          },
          render: popupRender<{ name: string; isNew: boolean }>({ label: (i) => `# ${i.name}`, hint: (i) => (i.isNew ? '새 태그로 붙이기' : '태그 붙이기'), empty: () => '' }) as never,
        }),
      ];
    },
  });

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    linkCard: {
      /** 링크 카드 넣기 */
      insertLinkCard: (p: LinkPreview) => ReturnType;
    };
  }
}

const safeHref = (h: string) => (/^https?:\/\//i.test(h) ? h : '#');

export const LinkCard = Node.create<{ rich: RichOptions }>({
  name: 'linkCard',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  addOptions: () => ({ rich: {} }),
  addAttributes: () => ({
    href: { default: '' },
    title: { default: '' },
    description: { default: '' },
    image: { default: '' },
    site: { default: '' },
  }),
  parseHTML: () => [
    {
      tag: 'div[data-type="link-card"]',
      getAttrs: (el) => {
        const e = el as HTMLElement;
        return { href: e.getAttribute('data-href') ?? '', title: e.getAttribute('data-title') ?? '', description: e.getAttribute('data-description') ?? '', image: e.getAttribute('data-image') ?? '', site: e.getAttribute('data-site') ?? '' };
      },
    },
  ],
  renderHTML: ({ node }) => {
    const a = node.attrs as Record<string, string>;
    return ['div', mergeAttributes({ 'data-type': 'link-card', 'data-href': a.href, 'data-title': a.title, 'data-description': a.description, 'data-image': a.image, 'data-site': a.site, class: 'sn-linkcard' }),
      ['a', { href: safeHref(a.href), target: '_blank', rel: 'noopener noreferrer' }, a.title || a.href]];
  },
  renderText: ({ node }) => `${node.attrs.title || ''} ${node.attrs.href}`.trim(),
  addCommands() {
    return {
      insertLinkCard: (p) => ({ commands }) =>
        commands.insertContent({ type: this.name, attrs: { href: p.url, title: p.title, description: p.description, image: p.image, site: p.site } }),
    };
  },
  addNodeView() {
    const rich = this.options.rich;
    return ({ node, editor, getPos }) => {
      const a = node.attrs as Record<string, string>;
      const dom = document.createElement('div');
      dom.className = 'sn-linkcard';
      dom.contentEditable = 'false';
      const link = document.createElement('a');
      link.href = safeHref(a.href);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.className = 'sn-linkcard-main';
      link.onclick = (ev) => {
        ev.preventDefault();
        if (rich.openUrl) rich.openUrl(a.href);
        else window.open(safeHref(a.href), '_blank', 'noopener');
      };
      const text = document.createElement('div');
      text.className = 'sn-linkcard-text';
      const t = document.createElement('div');
      t.className = 'sn-linkcard-title';
      t.textContent = a.title || a.href;
      const d = document.createElement('div');
      d.className = 'sn-linkcard-desc';
      d.textContent = a.description;
      const s = document.createElement('div');
      s.className = 'sn-linkcard-site';
      s.textContent = a.site || a.href;
      text.append(t, ...(a.description ? [d] : []), s);
      link.append(text);
      if (a.image && /^https:\/\//.test(a.image)) {
        const img = document.createElement('img');
        img.src = a.image;
        img.alt = '';
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        img.onerror = () => img.remove();
        link.append(img);
      }
      dom.append(link);
      if (editor.isEditable) {
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'sn-linkcard-back';
        back.textContent = '글로 보기';
        back.title = '카드를 보통 링크 글로 바꿉니다';
        back.onmousedown = (ev) => ev.preventDefault();
        back.onclick = () => {
          const pos = typeof getPos === 'function' ? getPos() : null;
          if (pos == null) return;
          editor.chain().focus().insertContentAt({ from: pos, to: pos + node.nodeSize }, { type: 'paragraph', content: [{ type: 'text', text: a.title || a.href, marks: [{ type: 'link', attrs: { href: a.href } }] }] }).run();
        };
        dom.append(back);
      }
      return { dom };
    };
  },
});

/** 커서가 있는 링크(또는 주소만 쓴 문단)를 카드로 바꾼다 */
export async function linkToCard(editor: Editor, rich: RichOptions): Promise<string | null> {
  if (!rich.linkPreview) return '이 서버에서는 링크 카드를 만들 수 없습니다.';
  const href = (editor.getAttributes('link').href as string | undefined) ?? null;
  if (!href || !/^https?:\/\//i.test(href)) return '링크 위에 커서를 두세요.';
  let p: LinkPreview;
  try {
    p = await rich.linkPreview(href);
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  const { $from } = editor.state.selection;
  const para = $from.parent;
  // 문단 전체가 그 링크 하나면 문단을 카드로, 아니면 문단 뒤에 카드를 더한다
  const onlyLink = para.textContent.trim() === para.textContent.trim() && para.childCount === 1 && para.firstChild?.marks.some((m) => m.type.name === 'link');
  const start = $from.before();
  const end = $from.after();
  const card = { type: 'linkCard', attrs: { href: p.url || href, title: p.title, description: p.description, image: p.image, site: p.site } };
  if (onlyLink) editor.chain().focus().insertContentAt({ from: start, to: end }, card).run();
  else editor.chain().focus().insertContentAt(end, card).run();
  return null;
}

export function extraExtensions(rich: RichOptions) {
  return [Calc(rich), Emoji(rich), HashTag(rich), LinkCard.configure({ rich })];
}
