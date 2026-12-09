/** 작업 설명 칸: 위에 작은 서식 줄(굵게·기울임·밑줄·취소선·목록·링크), 아래 글자 칸. 값은 마크다운 글자 */
import { useRef, type ReactNode } from 'react';
import { Bold, Italic, Link2, List, ListOrdered, Strikethrough, Underline } from 'lucide-react';
import { linkSelection, toggleLines, wrapSelection, type TextEdit } from '../../core/mdText';
import { useDialogs } from '../dialogs';

export function DescBox({ value, onChange, placeholder, label }: { value: string; onChange(v: string): void; placeholder: string; label: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const { prompt } = useDialogs();
  const apply = (f: (e: TextEdit) => TextEdit) => {
    const el = ref.current;
    if (!el) return;
    const r = f({ value, start: el.selectionStart, end: el.selectionEnd });
    onChange(r.value);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(r.start, r.end); });
  };
  const link = async () => {
    const el = ref.current;
    if (!el) return;
    const sel = { value, start: el.selectionStart, end: el.selectionEnd };
    const url = (await prompt({ title: '링크', label: '주소', initial: 'https://' }))?.trim();
    if (url && /^https?:\/\/\S+$/i.test(url)) apply(() => linkSelection(sel, url));
  };
  const btn = (name: string, icon: ReactNode, run: () => void) => (
    <button type="button" title={name} aria-label={name} onMouseDown={(e) => e.preventDefault()} onClick={run}
      className="flex h-6 w-6 items-center justify-center rounded text-ink hover:bg-surface">{icon}</button>
  );
  const sep = <span className="mx-1 h-4 w-px bg-line" aria-hidden />;
  return (
    <div className="w-full overflow-hidden rounded-lg border border-line focus-within:border-accent">
      <div role="toolbar" aria-label="설명 서식" className="flex items-center gap-0.5 bg-editor px-2 py-1">
        {btn('굵게', <Bold size={14} strokeWidth={2.5} />, () => apply((e) => wrapSelection(e, '**')))}
        {btn('기울임', <Italic size={14} />, () => apply((e) => wrapSelection(e, '*')))}
        {btn('밑줄', <Underline size={14} />, () => apply((e) => wrapSelection(e, '<u>', '</u>')))}
        {btn('취소선', <Strikethrough size={14} />, () => apply((e) => wrapSelection(e, '~~')))}
        {sep}
        {btn('글머리 목록', <List size={15} />, () => apply((e) => toggleLines(e, 'bullet')))}
        {btn('번호 목록', <ListOrdered size={15} />, () => apply((e) => toggleLines(e, 'number')))}
        {sep}
        {btn('링크', <Link2 size={14} />, () => void link())}
      </div>
      <textarea ref={ref} value={value} placeholder={placeholder} aria-label={label} rows={2} onChange={(e) => onChange(e.target.value)}
        className="block min-h-[60px] w-full resize-y bg-transparent px-3 py-2.5 text-[15px] text-ink outline-none placeholder:text-ink-3" />
    </div>
  );
}
