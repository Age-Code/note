/**
 * 템플릿 고르기 창: 내 템플릿 + 기본 갤러리. 왼쪽 목록, 오른쪽 미리보기.
 * 새 노트 만들기(+ 메뉴), 빈 노트에 채우기, 데일리 노트 템플릿 고르기에서 같이 쓴다.
 */
import { safeDoc } from '../../core/safeDoc';
import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { EditorContent, useEditor } from '@tiptap/react';
import { FileText, LayoutTemplate, Search, X } from 'lucide-react';
import { db } from '../../db/db';
import { BUILTIN_TEMPLATES, instantiate } from '../../core/templates';
import { myFiles, noteExtensions } from '../Editor';

export interface PickItem {
  id: string;
  name: string;
  group: string;
  description: string;
  title: string;
  content: unknown;
}

/** 내 템플릿(이름순) + 기본 갤러리 */
export function useTemplateItems(): PickItem[] {
  const mine = useLiveQuery(() => db.templates.orderBy('name').toArray(), []) ?? [];
  return useMemo(
    () => [
      ...mine.map((t) => ({ id: t.guid, name: t.name, group: '내 템플릿', description: t.contentText.slice(0, 80), title: t.title, content: t.content })),
      ...BUILTIN_TEMPLATES.map((b) => ({ id: b.id, name: b.name, group: `기본 · ${b.category}`, description: b.description, title: b.title, content: b.content })),
    ],
    [mine],
  );
}

export function TemplatePicker({ heading = '템플릿으로 새 노트', actionText = '이 템플릿 사용', blank, current, onPick, onClose }: {
  heading?: string;
  actionText?: string;
  /** '빈 노트' 항목을 맨 위에 둔다 (데일리 노트 설정용) */
  blank?: boolean;
  current?: string;
  onPick(id: string): void;
  onClose(): void;
}) {
  const items = useTemplateItems();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(current ?? null);
  const all = useMemo(() => (blank ? [{ id: 'blank', name: '빈 노트', group: '', description: '템플릿 없이 빈 노트로', title: '', content: { type: 'doc', content: [{ type: 'paragraph' }] } }, ...items] : items), [items, blank]);
  const shown = all.filter((i) => !q.trim() || `${i.name} ${i.description}`.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase()));
  const picked = shown.find((i) => i.id === sel) ?? shown[0];
  const groups = [...new Set(shown.map((i) => i.group))];

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/20 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label={heading}
        className="flex h-[min(600px,90vh)] w-[min(880px,94vw)] flex-col overflow-hidden rounded-2xl border border-line bg-app shadow-modal"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <div className="flex items-center gap-3 border-b border-line px-5 py-3.5">
          <LayoutTemplate size={18} className="text-ink-2" />
          <h2 className="flex-1 text-[17px] font-semibold text-ink">{heading}</h2>
          <button onClick={onClose} aria-label="닫기" className="flex h-7 w-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface"><X size={16} /></button>
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="flex w-[280px] shrink-0 flex-col border-r border-line">
            <div className="relative p-3">
              <Search size={14} className="pointer-events-none absolute left-6 top-1/2 -translate-y-1/2 text-ink-2" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="템플릿 찾기" aria-label="템플릿 찾기" className="h-9 w-full rounded-lg bg-surface pl-8 pr-2 text-[13px] text-ink outline-none focus:ring-1 focus:ring-accent" />
            </div>
            <div className="flex-1 overflow-y-auto px-2 pb-3" role="listbox" aria-label="템플릿 목록">
              {groups.map((g) => (
                <div key={g || 'blank'}>
                  {g && <div className="px-2 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-ink-3">{g}</div>}
                  {shown.filter((i) => i.group === g).map((i) => (
                    <button
                      key={i.id}
                      role="option"
                      aria-selected={picked?.id === i.id}
                      onClick={() => setSel(i.id)}
                      onDoubleClick={() => onPick(i.id)}
                      className={`block w-full rounded-lg px-2.5 py-2 text-left ${picked?.id === i.id ? 'bg-surface' : 'hover:bg-surface/60'}`}
                    >
                      <div className="truncate text-[14px] font-medium text-ink">{i.name}</div>
                      <div className="truncate text-[12px] text-ink-3">{i.description || '내용 없음'}</div>
                    </button>
                  ))}
                </div>
              ))}
              {!shown.length && <p className="px-3 py-6 text-center text-[13px] text-ink-3">맞는 템플릿이 없습니다</p>}
            </div>
          </div>
          <div className="flex min-w-0 flex-1 flex-col bg-editor">
            {picked ? <TemplatePreview key={picked.id} title={picked.title} content={picked.content} /> : <div className="flex-1" />}
            <div className="flex items-center gap-2 border-t border-line px-5 py-3">
              <span className="flex-1 truncate text-[12px] text-ink-3">{picked && picked.id !== 'blank' ? '{{날짜}} 같은 값은 만들 때 그날 날짜로 바뀝니다' : ''}</span>
              <button onClick={onClose} className="h-9 rounded-full px-4 text-[14px] text-ink-2 hover:bg-surface">취소</button>
              <button disabled={!picked} onClick={() => picked && onPick(picked.id)} className="h-9 rounded-full bg-primary px-4 text-[14px] font-semibold text-on-primary disabled:opacity-50">{actionText}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 읽기 전용 미리보기 (값은 오늘 날짜로 채워서 보여 준다) */
export function TemplatePreview({ title, content }: { title: string; content: unknown }) {
  const filled = useMemo(() => instantiate({ title, content }), [title, content]);
  const editor = useEditor({ extensions: noteExtensions('', { source: myFiles, onError: () => {} }), content: safeDoc(filled.content) as object, editable: false, editorProps: { attributes: { class: 'sn-prose' } } });
  useEffect(() => () => editor?.destroy(), [editor]);
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-[640px] px-10 pb-10 pt-6">
        <div className="mb-2 flex items-center gap-1.5 text-[12px] text-ink-3"><FileText size={13} /> 미리보기</div>
        <div className="mb-2 text-[26px] font-semibold leading-9 text-ink">{filled.title || <span className="text-ink-3">제목 없음</span>}</div>
        <div className="pointer-events-none"><EditorContent editor={editor} /></div>
      </div>
    </div>
  );
}
