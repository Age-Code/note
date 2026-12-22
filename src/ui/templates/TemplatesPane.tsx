/**
 * 템플릿 화면 (명세 ③ 사이드바 Templates, 00 '템플릿: 기본 갤러리 + 직접 만든 템플릿').
 * 왼쪽: 내 템플릿 · 기본 갤러리. 오른쪽: 내 템플릿은 바로 고치고, 기본 템플릿은 미리보기와 '복사해서 고치기'.
 */
import { safeDoc } from '../../core/safeDoc';
import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { EditorContent, useEditor, type Editor as TEditor } from '@tiptap/react';
import { ChevronLeft, Bold, CheckSquare, FilePlus2, Heading, Italic, LayoutTemplate, List, ListOrdered, Paperclip, Quote, Redo2, Table as TableIcon, Undo2 } from 'lucide-react';
import { db } from '../../db/db';
import { repo } from '../../db/repo';
import type { NoteTemplate } from '../../core/types';
import { VAR_HELP, isBuiltin } from '../../core/templates';
import { useDialogs, useSafe } from '../dialogs';
import { Menu } from '../Menu';
import { myFiles, noteExtensions, pickFiles, Sep, TB } from '../Editor';
import { insertFiles } from '../fileNodes';
import { TableBar } from '../TableBar';
import { relTime } from '../view';
import { TemplatePreview, useTemplateItems } from './TemplatePicker';

export function TemplatesPane({ onUse }: { onUse(id: string): void }) {
  const items = useTemplateItems();
  const [sel, setSel] = useState<string | null>(() => localStorage.getItem('sn.templates.sel'));
  // 좁은 화면은 목록과 내용을 하나씩만 보인다
  const [detail, setDetail] = useState(false);
  const safe = useSafe();
  const picked = items.find((i) => i.id === sel) ?? items[0];
  useEffect(() => { if (picked) localStorage.setItem('sn.templates.sel', picked.id); }, [picked?.id]);
  const groups = [...new Set(items.map((i) => i.group))];
  const mineCount = items.filter((i) => !isBuiltin(i.id)).length;

  const create = async () => {
    const t = await safe(() => repo.createTemplate());
    if (t) { setSel(t.guid); setDetail(true); }
  };

  return (
    <>
      {/* Evernote 템플릿 화면: 노트 목록처럼 바탕 위 목록 칸(제목·개수 · 아이콘 줄) + 오른쪽 편집기 판 */}
      <section className={`ml-2 flex w-[348px] shrink-0 flex-col max-md:ml-0 max-md:w-full ${detail ? 'max-md:hidden' : ''}`}>
        <div className="flex items-baseline gap-2 px-4 pt-4">
          <h1 className="text-[22px] font-semibold leading-7 text-ink">템플릿</h1>
          <span className="text-[13px] text-ink-3">{items.length}</span>
        </div>
        <div className="flex h-11 items-center gap-3 px-4">
          <span className="flex-1 truncate text-[12px] text-ink-3">내 템플릿 {mineCount}개 · 기본 {items.length - mineCount}개</span>
          <button onClick={create} title="새 템플릿" aria-label="새 템플릿" className="flex h-7 w-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface hover:text-ink"><FilePlus2 size={18} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-3 pb-4">
          {groups.map((g) => (
            <div key={g}>
              <div className="px-2 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-ink-3">{g}</div>
              {items.filter((i) => i.group === g).map((i) => (
                <button key={i.id} onClick={() => { setSel(i.id); setDetail(true); }} className={`block w-full rounded-lg px-3 py-2 text-left ${picked?.id === i.id ? 'bg-surface' : 'hover:bg-surface/60'}`}>
                  <div className="truncate text-[14px] font-medium text-ink">{i.name}</div>
                  <div className="truncate text-[12px] text-ink-3">{i.description || '내용 없음'}</div>
                </button>
              ))}
            </div>
          ))}
          {mineCount === 0 && (
            <p className="mx-2 mt-4 rounded-lg bg-surface/60 p-3 text-[12px] leading-5 text-ink-2">
              자주 쓰는 노트는 노트 ··· 메뉴의 '템플릿으로 저장'으로 내 템플릿이 됩니다. 기본 템플릿을 복사해 고쳐 쓸 수도 있습니다.
            </p>
          )}
        </div>
      </section>
      <div className={`my-1.5 ml-2 mr-1.5 flex min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-line/70 bg-editor shadow-pop ${detail ? '' : 'max-md:hidden'}`}>
        <button onClick={() => setDetail(false)} className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-3 text-left text-[13.5px] text-ink-2 md:hidden"><ChevronLeft size={16} /> 템플릿</button>
        {!picked ? null : isBuiltin(picked.id) ? (
          <>
            <header className="flex h-[62px] shrink-0 items-center gap-2 px-4">
              <LayoutTemplate size={15} className="text-ink-2" />
              <span className="flex-1 truncate text-[13px] text-ink-2">템플릿<span className="mx-1.5">›</span>{picked.name}</span>
            </header>
            {/* Evernote 템플릿 띠: 노란 바탕 · 안내 · [템플릿 사용] */}
            <div className="flex h-12 shrink-0 items-center gap-2 bg-[#775700] px-3 text-[14px] font-semibold text-[#ffe499]">
              <span className="min-w-0 flex-1 truncate"><span className="max-md:hidden">‘{picked.name}’ 기본 템플릿을 보는 중</span></span>
              <button onClick={async () => { const t = await safe(() => repo.copyBuiltinTemplate(picked.id)); if (t) setSel(t.guid); }} className="h-[30px] shrink-0 rounded-lg border border-[#bb8600] px-3 text-[12px] font-semibold text-[#ffe499] hover:bg-black/10">복사해서 고치기</button>
              <button onClick={() => onUse(picked.id)} className="h-[30px] shrink-0 rounded-lg border border-[#bb8600] px-3 text-[12px] font-semibold text-[#ffe499] hover:bg-black/10">이 템플릿 사용</button>
            </div>
            <TemplatePreview key={picked.id} title={picked.title} content={picked.content} />
          </>
        ) : (
          <TemplateEditorLoader key={picked.id} guid={picked.id} onUse={onUse} onDeleted={() => { setSel(null); setDetail(false); }} />
        )}
      </div>
    </>
  );
}

function TemplateEditorLoader({ guid, onUse, onDeleted }: { guid: string; onUse(id: string): void; onDeleted(): void }) {
  const tpl = useLiveQuery(() => db.templates.get(guid), [guid]);
  if (!tpl || tpl.guid !== guid) return null;
  return <TemplateEditor tpl={tpl} onUse={onUse} onDeleted={onDeleted} />;
}

function TemplateEditor({ tpl, onUse, onDeleted }: { tpl: NoteTemplate; onUse(id: string): void; onDeleted(): void }) {
  const { confirm, toast } = useDialogs();
  const safe = useSafe();
  const [name, setName] = useState(tpl.name);
  const [title, setTitle] = useState(tpl.title);
  const [saving, setSaving] = useState(false);
  const pending = useRef<{ name?: string; title?: string; content?: unknown }>({});
  const timer = useRef<number>(undefined);
  const flush = async () => {
    clearTimeout(timer.current);
    const p = pending.current;
    pending.current = {};
    if (!Object.keys(p).length) return;
    // 비운 이름은 저장하지 않는다 (입력을 떠날 때 되돌림)
    if (p.name !== undefined && !p.name.trim()) delete p.name;
    await safe(() => repo.updateTemplate(tpl.guid, p));
    setSaving(false);
  };
  const schedule = (patch: typeof pending.current) => {
    pending.current = { ...pending.current, ...patch };
    setSaving(true);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 400);
  };
  useEffect(() => () => void flush(), []);

  const editor = useEditor({
    extensions: noteExtensions('템플릿 내용을 입력하세요. {{날짜}}처럼 쓰면 노트를 만들 때 그날 값으로 바뀝니다.', { source: myFiles, onError: (m) => toast(m) }),
    content: safeDoc(tpl.content) as object,
    shouldRerenderOnTransaction: true,
    editorProps: { attributes: { class: 'sn-prose', 'aria-label': '템플릿 본문' } },
    onUpdate: ({ editor: ed }) => schedule({ content: ed.getJSON() }),
  });
  // 다른 기기에서 고친 것이 들어오면 (여기서 고치는 중이 아닐 때만) 반영
  useEffect(() => {
    if (tpl.dirty || Object.keys(pending.current).length) return;
    setName(tpl.name);
    setTitle(tpl.title);
    if (editor && JSON.stringify(editor.getJSON()) !== JSON.stringify(tpl.content)) editor.commands.setContent(safeDoc(tpl.content) as object, { emitUpdate: false });
  }, [tpl.usn, tpl.dirty]);

  const remove = async () => {
    if (!(await confirm({ title: `'${tpl.name}' 템플릿 삭제`, body: '이 템플릿으로 만든 노트는 그대로 남습니다.', confirmText: '삭제', danger: true }))) return;
    pending.current = {};
    await safe(() => repo.deleteTemplate(tpl.guid));
    onDeleted();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-[62px] shrink-0 items-center gap-2 px-4">
        <LayoutTemplate size={15} className="text-ink-2" />
        <span className="flex-1 truncate text-[13px] text-ink-2">내 템플릿 · {saving ? '저장 중…' : `${relTime(tpl.updated)} 수정`}</span>
        <Menu items={[{ label: '템플릿 삭제', danger: true, onSelect: remove }]} />
      </header>
      <div className="flex h-12 shrink-0 items-center gap-2 bg-[#775700] px-3 text-[14px] font-semibold text-[#ffe499]">
        <span className="min-w-0 flex-1 truncate">‘{name || '제목 없음'}’ 템플릿을 고치는 중</span>
        <button onClick={async () => { await flush(); onUse(tpl.guid); }} className="h-[30px] shrink-0 rounded-lg border border-[#bb8600] px-3 text-[12px] font-semibold text-[#ffe499] hover:bg-black/10">이 템플릿 사용</button>
      </div>
      {editor && <Toolbar editor={editor} attach={() => pickFiles((fs) => void insertFiles(editor, fs, myFiles, (m) => toast(m)))} />}
      {editor?.isActive('table') && <TableBar editor={editor} />}
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[900px] px-[86px] pb-24 pt-5 max-lg:px-8">
          <label className="mb-3 block">
            <span className="mb-1 block text-[12px] font-medium text-ink-2">템플릿 이름</span>
            <input value={name} onChange={(e) => { setName(e.target.value); schedule({ name: e.target.value }); }} onBlur={() => { if (!name.trim()) setName(tpl.name); }} aria-label="템플릿 이름" className="h-9 w-full max-w-[420px] rounded-lg border border-line bg-panel px-3 text-[14px] text-ink outline-none focus:border-accent" />
          </label>
          <div className="mb-1 text-[12px] text-ink-3">노트 제목 · 쓸 수 있는 값 {VAR_HELP}</div>
          <input
            value={title}
            placeholder="노트 제목 (예: {{날짜}} 회의)"
            aria-label="노트 제목 틀"
            onChange={(e) => { setTitle(e.target.value); schedule({ title: e.target.value }); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); editor?.commands.focus('start'); } }}
            className="mb-2 w-full bg-transparent py-2 text-[28px] font-semibold leading-10 text-ink outline-none placeholder:text-ink-3"
          />
          <EditorContent editor={editor} />
        </div>
      </div>
    </div>
  );
}

function Toolbar({ editor, attach }: { editor: TEditor; attach(): void }) {
  return (
    <div className="flex h-10 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-line px-3" role="toolbar" aria-label="서식">
      <TB label="실행 취소" onClick={() => editor.chain().focus().undo().run()}><Undo2 size={16} /></TB>
      <TB label="다시 실행" onClick={() => editor.chain().focus().redo().run()}><Redo2 size={16} /></TB>
      <Sep />
      <Menu label="글 스타일" align="left" trigger={<span className="flex items-center gap-1 px-1.5 text-[13px]"><Heading size={15} /> Aa</span>}
        items={[
          { label: '본문', onSelect: () => editor.chain().focus().setParagraph().run() },
          { label: '큰 제목', onSelect: () => editor.chain().focus().toggleHeading({ level: 1 }).run() },
          { label: '중간 제목', onSelect: () => editor.chain().focus().toggleHeading({ level: 2 }).run() },
          { label: '작은 제목', onSelect: () => editor.chain().focus().toggleHeading({ level: 3 }).run() },
        ]} />
      <Sep />
      <TB label="굵게" active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}><Bold size={16} /></TB>
      <TB label="기울임" active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic size={16} /></TB>
      <Sep />
      <TB label="글머리 목록" active={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()}><List size={16} /></TB>
      <TB label="번호 목록" active={editor.isActive('orderedList')} onClick={() => editor.chain().focus().toggleOrderedList().run()}><ListOrdered size={16} /></TB>
      <TB label="체크리스트" active={editor.isActive('taskList')} onClick={() => editor.chain().focus().toggleTaskList().run()}><CheckSquare size={16} /></TB>
      <TB label="인용" active={editor.isActive('blockquote')} onClick={() => editor.chain().focus().toggleBlockquote().run()}><Quote size={16} /></TB>
      <Sep />
      <TB label="표 넣기" active={editor.isActive('table')} onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}><TableIcon size={16} /></TB>
      <TB label="이미지·파일 첨부" onClick={attach}><Paperclip size={16} /></TB>
    </div>
  );
}
