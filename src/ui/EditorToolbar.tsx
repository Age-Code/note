/**
 * 편집 툴바 조각 — Evernote 웹 편집기 툴바 순서(넣기 ▾ · 작업·일정·녹음 │ 되돌리기 │ AI ▾ │ Aa ▾ │ 글꼴 ▾ │ 크기 ▾ │ 색 ▾ │ B I U │ 더 보기 ▾)
 * 를 따르는 메뉴들. 메뉴 안 항목은 모두 우리 말로.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Editor } from '@tiptap/react';
import type { ComponentType } from 'react';
import { ChevronDown, ChevronRight, PlusCircle, Search, AtSign, Calendar, CalendarDays, CalendarPlus, ChevronsDownUp, CircleCheck, Clock, Code, FilePlus2, FileSymlink, Hash, Heading1, Heading2, Heading3, Heading4, Image as ImageIcon, Link2, List, ListChecks, ListOrdered, ListTree, MessageSquareQuote, Mic, Minus, Paperclip, PenLine, Pilcrow, Quote, SeparatorHorizontal, Sigma, SquareArrowOutUpRight, SquareCode, SquareSigma, Table, Workflow, AlignLeft, AlignCenter, AlignRight, AlignJustify, IndentIncrease, IndentDecrease, Strikethrough, Superscript, Subscript, RemoveFormatting, Eraser, Lock } from 'lucide-react';
import { SLASH_SECTIONS, filterSlash, type SlashItem } from './slash';
import { DEFAULT_FONT_SIZE, FONTS, FONT_SIZES } from './formatKit';
import { Popover, indent } from './NoteTools';
import type { AiAction } from '../core/ai';

/** 넣기 메뉴 항목 아이콘 (Evernote 넣기 메뉴처럼 줄마다 아이콘) */
const INSERT_ICONS: Record<string, ComponentType<{ size?: number }>> = { task: CircleCheck, event: CalendarPlus, newlinked: FilePlus2, notelink: FileSymlink, mention: AtSign, inlinetag: Hash, datemention: CalendarDays, link: Link2, toc: ListTree, table: Table, hr: Minus, pagebreak: SeparatorHorizontal, quote: Quote, callout: MessageSquareQuote, toggle: ChevronsDownUp, h1: Heading1, h2: Heading2, h3: Heading3, h4: Heading4, p: Pilcrow, ul: List, check: ListChecks, ol: ListOrdered, image: ImageIcon, file: Paperclip, record: Mic, sketch: PenLine, linkcard: SquareArrowOutUpRight, code: SquareCode, inlinecode: Code, math: Sigma, mathblock: SquareSigma, diagram: Workflow, date: Calendar, time: Clock };
const row = 'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[14px] font-medium text-ink-menu hover:bg-surface disabled:opacity-40';
const head = 'px-2.5 pb-1 pt-2 text-[12px] font-semibold text-ink-3';

/** 넣기 ▾ — 위에 찾기 칸, 아래 여섯 묶음 (슬래시 메뉴와 같은 목록) */
export function InsertMenu({ onRun, hide }: { onRun(item: SlashItem): void; hide?: (id: string) => boolean }) {
  return (
    <Popover label="넣기" trigger={<span className="flex items-center gap-1 px-1.5 text-[13px] font-medium text-ink"><PlusCircle size={15} className="text-primary" /> 넣기 <ChevronDown size={12} /></span>}>
      {(close) => <InsertList onRun={(it) => { close(); onRun(it); }} hide={hide} />}
    </Popover>
  );
}

function InsertList({ onRun, hide }: { onRun(item: SlashItem): void; hide?: (id: string) => boolean }) {
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useMemo(() => filterSlash(q).filter((i) => !hide?.(i.id)), [q, hide]);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => setIdx(0), [q]);
  return (
    <div className="w-[316px]">
      <div className="relative p-2">
        <Search size={18} className="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2 text-ink-2" aria-hidden />
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="넣을 항목 찾기…" aria-label="넣을 것 찾기"
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(list.length - 1, i + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
            else if (e.key === 'Enter' && list[idx]) { e.preventDefault(); onRun(list[idx]); }
          }}
          className="h-[42px] w-full rounded-lg border border-accent bg-editor pl-10 pr-3 text-[14px] text-ink outline-none placeholder:text-ink-3" />
      </div>
      <div className="max-h-[min(560px,65vh)] overflow-y-auto px-1.5 pb-2" role="listbox" aria-label="넣기">
        {list.length === 0 && <div className="px-2.5 py-2 text-[13px] text-ink-3">맞는 항목이 없어요.</div>}
        {SLASH_SECTIONS.map((sec) => {
          const items = list.filter((i) => i.section === sec);
          if (!items.length) return null;
          return (
            <div key={sec}>
              <div className={head}>{sec}</div>
              {items.map((it) => (
                <button key={it.id} role="option" aria-selected={list[idx] === it} onMouseDown={(e) => e.preventDefault()} onClick={() => onRun(it)}
                  onMouseEnter={() => setIdx(list.indexOf(it))}
                  className={`${row} ${list[idx] === it ? 'bg-surface' : ''}`}>{(() => { const I = INSERT_ICONS[it.id]; return <span className="flex w-5 justify-center text-ink-2" aria-hidden>{I ? <I size={18} /> : null}</span>; })()}{it.label}</button>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function MenuPop({ label, trigger, children, width = 240 }: { label: string; trigger: ReactNode; children: (close: () => void) => ReactNode; width?: number }) {
  return (
    <Popover label={label} trigger={trigger}>
      {(close) => <div className="max-h-[70vh] overflow-y-auto p-1.5" style={{ width }} role="menu" aria-label={label}>{children(close)}</div>}
    </Popover>
  );
}

const Item = ({ onClick, active, children, disabled, style }: { onClick(): void; active?: boolean; children: ReactNode; disabled?: boolean; style?: React.CSSProperties }) => (
  <button type="button" role="menuitem" disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={onClick} style={style}
    className={`${row} ${active ? 'text-primary' : ''}`}>{children}</button>
);
const I = ({ c: C }: { c: ComponentType<{ size?: number }> }) => <span className="flex w-4 justify-center text-ink-2" aria-hidden><C size={16} /></span>;
const Line = () => <div className="my-1 h-px bg-line" />;

/** Aa ▾ — 문단 종류 바꾸기 */
export function HeadingMenu({ editor, onToggle }: { editor: Editor; onToggle(): void }) {
  const cur = [1, 2, 3, 4].find((l) => editor.isActive('heading', { level: l })) ?? 0;
  const names = ['본문', '큰 제목', '중간 제목', '작은 제목', '아주 작은 제목'];
  const sizes = [15, 22, 19, 17, 15];
  return (
    <MenuPop label="문단 종류" trigger={<span className="flex items-center gap-0.5 px-1.5 text-[13px] font-semibold">Aa <ChevronDown size={11} /></span>}>
      {(close) => (
        <>
          <div className={head}>바꾸기</div>
          {names.map((n, l) => (
            <Item key={n} active={cur === l} onClick={() => { close(); if (l === 0) editor.chain().focus().setParagraph().run(); else editor.chain().focus().setHeading({ level: l as 1 | 2 | 3 | 4 }).run(); }}>
              <span style={{ fontSize: sizes[l], fontWeight: l ? 700 : 500 }}>{n}</span>
            </Item>
          ))}
          <Line />
          <Item onClick={() => { close(); onToggle(); }}>토글</Item>
        </>
      )}
    </MenuPop>
  );
}

/** 글꼴 ▾ */
export function FontMenu({ editor }: { editor: Editor }) {
  const cur = (editor.getAttributes('textStyle').fontFamily as string | undefined) ?? null;
  const name = FONTS.find((f) => f.value === cur)?.name ?? (cur ? '다른 글꼴' : FONTS[0].name);
  return (
    <MenuPop label="글꼴" width={200} trigger={<span className="flex w-[84px] items-center justify-between gap-0.5 px-1.5 text-[13px]"><span className="truncate">{name}</span><ChevronDown size={11} className="shrink-0" /></span>}>
      {(close) => FONTS.map((f) => (
        <Item key={f.name} active={f.value === cur} style={f.value ? { fontFamily: f.value } : undefined}
          onClick={() => { close(); if (f.value) editor.chain().focus().setFontFamily(f.value).run(); else editor.chain().focus().unsetFontFamily().run(); }}>
          <span className="flex-1">{f.name}</span>{f.value === cur && '✓'}
        </Item>
      ))}
    </MenuPop>
  );
}

/** 글자 크기 ▾ — 숫자를 직접 넣거나 목록에서 고른다 */
export function SizeMenu({ editor }: { editor: Editor }) {
  const raw = editor.getAttributes('textStyle').fontSize as string | undefined;
  const cur = raw ? parseInt(raw, 10) : DEFAULT_FONT_SIZE;
  const set = (n: number) => {
    if (!Number.isFinite(n) || n < 4 || n > 200) return;
    if (n === DEFAULT_FONT_SIZE) editor.chain().focus().unsetFontSize().run();
    else editor.chain().focus().setFontSize(`${Math.round(n)}px`).run();
  };
  return (
    <MenuPop label="글자 크기" width={96} trigger={<span className="flex w-[46px] items-center justify-between px-1.5 text-[13px] tabular-nums">{cur}<ChevronDown size={11} /></span>}>
      {(close) => (
        <>
          <input defaultValue={cur} inputMode="numeric" aria-label="글자 크기 직접 넣기" className="mb-1 h-7 w-full rounded border border-line bg-editor px-2 text-[13px] text-ink outline-none focus:border-accent"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); close(); set(Number((e.target as HTMLInputElement).value)); } }} />
          {FONT_SIZES.map((n) => <Item key={n} active={n === cur} onClick={() => { close(); set(n); }}><span className="flex-1 tabular-nums">{n}</span>{n === cur && '✓'}</Item>)}
        </>
      )}
    </MenuPop>
  );
}

/** AI ▾ — Evernote 'AI Edit': 요약 › · 어조 바꾸기 › · 맞춤법 고치기 · 글쓰기 돕기 › · 자연스럽게 · 번역 › · 초안 ›
 * 하위 메뉴는 항목 오른쪽에 붙어 열린다 (마우스를 올리거나 누르면). */
export function AiMenu({ open }: { open(a?: AiAction): void }) {
  const groups: [string, [string, AiAction][]][] = [
    ['요약', [['짧게 요약', 'summary'], ['글머리표로', 'bullets'], ['할 일 뽑기', 'actions'], ['회의록으로', 'meeting']]],
    ['어조 바꾸기', [['격식 있게', 'formal'], ['더 짧게', 'shorter'], ['더 길게', 'longer']]],
    ['맞춤법 고치기', [['맞춤법 고치기', 'fix']]],
    ['글쓰기 돕기', [['이어 쓰기', 'continue'], ['제목 짓기', 'title'], ['표로 정리', 'table']]],
    ['자연스럽게 다듬기', [['자연스럽게 다듬기', 'rewrite']]],
    ['번역', [['영어로', 'translate_en'], ['한국어로', 'translate_ko']]],
    ['초안 쓰기', [['이메일', 'email']]],
  ];
  const [sub, setSub] = useState<number | null>(null);
  return (
    <Popover label="AI" trigger={<span className="flex items-center gap-0.5 px-1.5 text-[13px] font-medium text-primary">AI <ChevronDown size={11} /></span>}>
      {(close) => (
        <div className="w-[220px] p-1.5" role="menu" aria-label="AI" onMouseLeave={() => setSub(null)}>
          {groups.map(([g, acts], i) => acts.length === 1
            ? <div key={g} onMouseEnter={() => setSub(null)}><Item onClick={() => { close(); open(acts[0][1]); }}>{g}</Item></div>
            : (
              <div key={g} className="relative" onMouseEnter={() => setSub(i)}>
                <Item active={sub === i} onClick={() => setSub(sub === i ? null : i)}><span className="flex-1">{g}</span><ChevronRight size={15} /></Item>
                {sub === i && (
                  <div role="menu" aria-label={g} className="absolute left-full top-[-6px] z-10 ml-2 w-[180px] rounded-xl border border-line/70 bg-editor p-1.5 shadow-pop">
                    {acts.map(([n, a]) => <Item key={a} onClick={() => { close(); open(a); }}>{n}</Item>)}
                  </div>
                )}
              </div>
            ))}
          <Line />
          <div onMouseEnter={() => setSub(null)}><Item onClick={() => { close(); open('custom'); }}>직접 시키기…</Item></div>
        </div>
      )}
    </Popover>
  );
}

/** 더 보기 ▾ — Evernote 'More': 정렬·들여쓰기 | 취소선·첨자 | 서식 정리 (+ 이 앱의 인라인 코드·링크 카드·암호화) */
export function MoreFormatMenu({ editor, extra = [] }: { editor: Editor; extra?: { label: string; disabled?: boolean; icon?: ComponentType<{ size?: number }>; run(): void }[] }) {
  const run = (close: () => void, f: () => void) => () => { close(); f(); };
  const empty = editor.state.selection.empty;
  return (
    <MenuPop label="서식 더 보기" width={230} trigger={<span className="flex items-center gap-0.5 px-1.5 text-[13px] font-medium">더 보기 <ChevronDown size={11} /></span>}>
      {(close) => (
        <>
          <Item active={editor.isActive({ textAlign: 'left' })} onClick={run(close, () => editor.chain().focus().setTextAlign('left').run())}><I c={AlignLeft} />왼쪽 정렬</Item>
          <Item active={editor.isActive({ textAlign: 'center' })} onClick={run(close, () => editor.chain().focus().setTextAlign('center').run())}><I c={AlignCenter} />가운데 정렬</Item>
          <Item active={editor.isActive({ textAlign: 'right' })} onClick={run(close, () => editor.chain().focus().setTextAlign('right').run())}><I c={AlignRight} />오른쪽 정렬</Item>
          <Item active={editor.isActive({ textAlign: 'justify' })} onClick={run(close, () => editor.chain().focus().setTextAlign('justify').run())}><I c={AlignJustify} />양쪽 정렬</Item>
          <Item onClick={run(close, () => indent(editor, 1))}><I c={IndentIncrease} />들여쓰기</Item>
          <Item onClick={run(close, () => indent(editor, -1))}><I c={IndentDecrease} />내어쓰기</Item>
          <Line />
          <Item active={editor.isActive('strike')} onClick={run(close, () => editor.chain().focus().toggleStrike().run())}><I c={Strikethrough} />취소선</Item>
          <Item active={editor.isActive('superscript')} onClick={run(close, () => editor.chain().focus().toggleSuperscript().run())}><I c={Superscript} />위 첨자</Item>
          <Item active={editor.isActive('subscript')} onClick={run(close, () => editor.chain().focus().toggleSubscript().run())}><I c={Subscript} />아래 첨자</Item>
          <Item active={editor.isActive('code')} onClick={run(close, () => editor.chain().focus().toggleCode().run())}><I c={Code} />인라인 코드</Item>
          <Line />
          <Item disabled={empty} onClick={run(close, () => simplifyFormatting(editor))}><I c={RemoveFormatting} />서식 단순하게</Item>
          <Item disabled={empty} onClick={run(close, () => editor.chain().focus().unsetAllMarks().unsetTextAlign().run())}><I c={Eraser} />서식 모두 지우기</Item>
          {extra.length > 0 && <Line />}
          {extra.map((x) => <Item key={x.label} disabled={x.disabled} onClick={run(close, x.run)}><I c={x.icon ?? (x.label.includes('암호') ? Lock : SquareArrowOutUpRight)} />{x.label}</Item>)}
        </>
      )}
    </MenuPop>
  );
}

/** 서식 단순하게: 굵게·기울임·밑줄·링크는 두고 글꼴·크기·색·형광펜만 지운다 */
export function simplifyFormatting(editor: Editor) {
  editor.chain().focus().unsetFontFamily().unsetFontSize().unsetColor().unsetHighlight().run();
}

/** 노트 안 접는 구역(토글)이 있는지 */
export function hasDetailsNode(editor: Editor | null): boolean {
  if (!editor) return false;
  let found = false;
  editor.state.doc.descendants((n) => { if (found) return false; if (n.type.name === 'details') found = true; return !found; });
  return found;
}

/** 접는 구역을 모두 펼치거나 접는다 */
export function setAllDetails(editor: Editor, open: boolean) {
  const { tr } = editor.state;
  let changed = false;
  editor.state.doc.descendants((n, pos) => {
    if (n.type.name === 'details' && !!n.attrs.open !== open) { tr.setNodeMarkup(pos, undefined, { ...n.attrs, open }); changed = true; }
  });
  if (changed) editor.view.dispatch(tr);
  // 펼침 상태는 DOM에도 바로 반영 (Details 노드뷰가 attrs를 다시 읽지 않는 경우 대비)
  editor.view.dom.querySelectorAll<HTMLElement>('[data-type="details"]').forEach((el) => el.classList.toggle('is-open', open));
}
