/**
 * 이모지 반응 (Evernote 떠 있는 툴바 '☺ Reaction', 댓글 머리 '☺+').
 * - 본문에서 글을 고르고 반응을 누르면 이모지 고르기 창(260×400: 검색 + 묶음별 8열 격자)이 뜨고, 고르면 그 글에 단다.
 * - 본문에 단 반응은 그 글 끝에 작은 칩(이모지 + 수)으로 보인다. 칩을 누르면 내 반응을 켜고 끈다.
 * - 반응은 댓글처럼 서버에 따로 있다(본문을 바꾸지 않음). server/app/comments.py /reactions
 */
import type { Editor } from '@tiptap/react';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { Search, SmilePlus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { findQuote, quoteReactions, type ReactionChip, type NoteReaction } from '../core/comments';
import type { EmojiGroup } from '../core/emojiData';
import { blocksOf } from './CommentsPanel';
import { Popover } from './NoteTools';

const RECENT_KEY = 'sn.emoji.recent';
const recent = (): string[] => {
  try { const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 16) : []; } catch { return []; }
};
const remember = (e: string) => { try { localStorage.setItem(RECENT_KEY, JSON.stringify([e, ...recent().filter((x) => x !== e)].slice(0, 16))); } catch { /* 저장 못 해도 괜찮음 */ } };

let groupsPromise: Promise<EmojiGroup[]> | null = null;
const loadGroups = () => (groupsPromise ??= import('../core/emojiData').then((m) => m.EMOJI_GROUPS));

/** 이모지 고르기 창 — 위 검색 '이모지 검색…', 아래 묶음(최근·사람·동물·자연…)별 8열 격자 */
export function EmojiPicker({ onPick }: { onPick(emoji: string): void }) {
  const [groups, setGroups] = useState<EmojiGroup[] | null>(null);
  const [q, setQ] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { let on = true; void loadGroups().then((g) => on && setGroups(g)); input.current?.focus(); return () => { on = false; }; }, []);
  const shown = useMemo(() => {
    if (!groups) return [];
    const t = q.trim().toLocaleLowerCase();
    if (t) {
      const words = t.split(/\s+/);
      const hit = groups.flatMap((g) => g.items).filter(([, name]) => words.every((w) => name.toLocaleLowerCase().includes(w)));
      return [{ name: '검색 결과', items: hit.slice(0, 200) }];
    }
    const r = recent();
    const all = new Map(groups.flatMap((g) => g.items).map((x) => [x[0], x] as const));
    return [...(r.length ? [{ name: '최근 사용', items: r.map((e) => all.get(e) ?? ([e, e] as [string, string])) }] : []), ...groups];
  }, [groups, q]);
  const pick = (e: string) => { remember(e); onPick(e); };
  return (
    <div className="flex h-[400px] w-[264px] flex-col p-2" aria-label="이모지 고르기">
      <label className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-editor px-2 focus-within:border-primary">
        <Search size={13} className="text-ink-3" />
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="이모지 검색…" aria-label="이모지 검색"
          onKeyDown={(e) => { if (e.key === 'Enter') { const first = shown[0]?.items[0]; if (first) { e.preventDefault(); pick(first[0]); } } }}
          className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3" />
      </label>
      <div className="mt-1 min-h-0 flex-1 overflow-y-auto pr-0.5">
        {!groups && <p className="p-3 text-[12px] text-ink-3">불러오는 중…</p>}
        {groups && shown.every((g) => !g.items.length) && <p className="p-3 text-[12px] text-ink-3">맞는 이모지가 없습니다</p>}
        {shown.map((g) => g.items.length > 0 && (
          <section key={g.name} aria-label={g.name}>
            <h3 className="sticky top-0 z-[1] bg-app px-0.5 pb-1 pt-2 text-[12px] font-medium text-ink-2">{g.name}</h3>
            <div className="grid grid-cols-8">
              {g.items.map(([e, name]) => (
                <button key={e} type="button" title={name.split(' ').slice(0, 1).join(' ')} aria-label={e} onClick={() => pick(e)}
                  className="flex h-[31px] w-[31px] items-center justify-center rounded-md text-[22px] leading-none hover:bg-surface">{e}</button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

/**
 * ☺+ 단추 — 누르면 이모지 고르기 창. capture는 단추를 누르는 순간 값을 잡아 둔다
 * (검색 칸으로 포커스가 옮겨 가면 본문 선택이 풀리므로 고른 글을 미리 잡는다)
 */
export function ReactionButton({ label = '반응', onPick, capture, size = 15, children }: {
  label?: string; onPick(emoji: string, captured: string | null): void; capture?(): string | null; size?: number; children?: React.ReactNode;
}) {
  const held = useRef<string | null>(null);
  return (
    <span className="contents" onMouseDownCapture={() => { held.current = capture?.() ?? null; }}>
      <Popover label={label} trigger={children ?? <span className="flex h-7 w-7 items-center justify-center"><SmilePlus size={size} /></span>}>
        {(close) => <EmojiPicker onPick={(e) => { close(); onPick(e, held.current); }} />}
      </Popover>
    </span>
  );
}

const peopleText = (c: ReactionChip) => `${c.people.map((p) => p.split('@')[0]).join(', ')} 님이 ${c.emoji} 반응`;

/** 반응 칩 줄 (댓글 아래 등) — 누르면 내 반응 켜고 끄기 */
export function ReactionChips({ chips, onToggle, onAdd }: { chips: ReactionChip[]; onToggle(emoji: string): void; onAdd?(emoji: string): void }) {
  if (!chips.length && !onAdd) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1" role="group" aria-label="반응">
      {chips.map((c) => (
        <button key={c.emoji} type="button" onClick={() => onToggle(c.emoji)} title={peopleText(c)} aria-pressed={c.mine} aria-label={`${c.emoji} ${c.count}`}
          className={`flex h-6 items-center gap-1 rounded-full px-2 text-[12px] ring-1 ${c.mine ? 'bg-primary/15 text-ink ring-primary/60' : 'bg-surface text-ink-2 ring-line hover:ring-ink-3'}`}>
          <span className="text-[14px] leading-none">{c.emoji}</span>{c.count}
        </button>
      ))}
      {onAdd && chips.length > 0 && <ReactionButton label="반응 추가" onPick={onAdd} size={14} />}
    </div>
  );
}

// ── 본문에 단 반응: 그 글에 옅은 밑줄, 끝에 칩 ──────────────────────────────

type Groups = { quote: string; chips: ReactionChip[] }[];
const KEY = new PluginKey<{ groups: Groups; decos: DecorationSet }>('reactions');

function chipsDom(g: Groups[number], toggle: (quote: string, emoji: string) => void): HTMLElement {
  const wrap = document.createElement('span');
  wrap.className = 'sn-reacts';
  wrap.contentEditable = 'false';
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', '글에 단 반응');
  for (const c of g.chips) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = c.mine ? 'sn-react mine' : 'sn-react';
    b.title = peopleText(c);
    b.setAttribute('aria-pressed', String(c.mine));
    b.setAttribute('aria-label', `${c.emoji} ${c.count}`);
    const e = document.createElement('span');
    e.className = 'sn-react-e';
    e.textContent = c.emoji;
    b.append(e, String(c.count));
    b.addEventListener('mousedown', (ev) => ev.preventDefault());
    b.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); toggle(g.quote, c.emoji); });
    wrap.append(b);
  }
  return wrap;
}

function build(state: Pick<EditorState, 'doc'>, groups: Groups, toggle: (quote: string, emoji: string) => void): DecorationSet {
  const blocks = blocksOf({ state } as Pick<Editor, 'state'>);
  const decos: Decoration[] = [];
  for (const g of groups) {
    const r = findQuote(blocks, g.quote);
    if (!r) continue;
    decos.push(Decoration.inline(r.from, r.to, { class: 'sn-reacted' }));
    const sig = g.chips.map((c) => `${c.emoji}${c.count}${c.mine ? '!' : ''}`).join(',');
    decos.push(Decoration.widget(r.to, () => chipsDom(g, toggle), { side: 1, key: `react-${g.quote}-${sig}`, ignoreSelection: true, stopEvent: () => true }));
  }
  return DecorationSet.create(state.doc, decos);
}

/** 편집기에 본문 반응 칩을 붙인다. list가 바뀌면 다시 그린다 */
export function useQuoteReactions(editor: Editor | null, list: NoteReaction[] | undefined, toggle: (quote: string, emoji: string) => void) {
  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;
  const groups = useMemo(() => quoteReactions(list), [list]);
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const t = (q: string, e: string) => toggleRef.current(q, e);
    editor.registerPlugin(new Plugin<{ groups: Groups; decos: DecorationSet }>({
      key: KEY,
      state: {
        init: (_, state) => ({ groups: [] as Groups, decos: build(state, [], t) }),
        apply(tr, old) {
          const g = tr.getMeta(KEY) as Groups | undefined;
          if (g) return { groups: g, decos: build(tr, g, t) };
          if (!tr.docChanged) return old;
          return { groups: old.groups, decos: build(tr, old.groups, t) };
        },
      },
      props: { decorations: (state) => KEY.getState(state)?.decos },
    }));
    return () => { if (!editor.isDestroyed) editor.unregisterPlugin(KEY); };
  }, [editor]);
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.view.dispatch(editor.state.tr.setMeta(KEY, groups).setMeta('addToHistory', false));
  }, [editor, groups]);
}
