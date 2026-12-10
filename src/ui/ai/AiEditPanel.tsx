/**
 * AI 편집 (명세 ② §9 AI Edit / AI Cleanup): 고른 글을 요약·다듬기·번역하거나, 노트 전체를 정리·이어 쓰기·제목 제안.
 * 결과는 미리 보여 주고, 사용자가 '바꾸기'·'아래에 넣기'를 눌러야 노트에 들어간다. 창을 닫으면 결과는 버린다.
 */
import type { Editor } from '@tiptap/react';
import { DOMSerializer } from '@tiptap/pm/model';
import { Check, Copy, CornerDownLeft, Loader2, RotateCcw, Sparkles, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AI_EDIT_GROUPS, AI_LABEL, htmlHashes, type AiAction } from '../../core/ai';
import { aiApi } from '../../db/server';
import { useAi } from './AiContext';
import { saveSettings, useAppSettings } from '../settingsStore';
import { upsertPrompt } from '../../core/settings';

interface Result {
  action: AiAction;
  html?: string;
  text?: string;
}

/** 고른 부분을 HTML로 (목록·표 모양을 살려 AI에 넘긴다) */
function selectionHtml(editor: Editor, from: number, to: number): string {
  if (from === to) return '';
  const slice = editor.state.doc.slice(from, to);
  const div = document.createElement('div');
  div.appendChild(DOMSerializer.fromSchema(editor.schema).serializeFragment(slice.content));
  return div.innerHTML;
}

export function AiEditPanel({ editor, onClose, onTitle, start }: { editor: Editor; onClose(): void; onTitle(title: string): void; start?: AiAction }) {
  const { status, refresh, texts } = useAi();
  // 창을 열 때의 선택 범위 (결과를 넣을 자리)
  const range = useRef({ from: editor.state.selection.from, to: editor.state.selection.to });
  const hasSel = range.current.from !== range.current.to;
  const [busy, setBusy] = useState<AiAction | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [instruction, setInstruction] = useState('');
  const prompts = useAppSettings().prompts ?? [];
  const last = useRef<{ action: AiAction; instruction?: string } | null>(null);

  const run = async (action: AiAction, instr?: string) => {
    last.current = { action, instruction: instr };
    setBusy(action);
    setError(null);
    setResult(null);
    const { from, to } = range.current;
    const sel = selectionHtml(editor, from, to);
    let whole = editor.getHTML();
    if (action === 'meeting') {
      // 노트에 든 녹음을 받아쓴 글도 회의 내용으로 넘긴다
      const heard: string[] = [];
      editor.state.doc.descendants((n) => {
        const t = typeof n.attrs?.hash === 'string' ? texts.get(n.attrs.hash) : undefined;
        if (t?.kind === 'audio' && t.text) heard.push(t.text);
      });
      if (heard.length) whole += heard.map((t) => `<h4>녹음 받아쓰기</h4><p>${t.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`).join('');
    }
    // 고른 글이 없으면 노트 전체를 대상으로 (이어 쓰기·제목·정리는 원래 노트 전체)
    const html = action === 'cleanup' || action === 'title' ? '' : sel || (action === 'continue' || action === 'meeting' ? '' : whole);
    try {
      const r = await aiApi.edit(action, { html, context: whole, instruction: instr });
      if (action === 'cleanup' && r.html) {
        const lost = [...htmlHashes(whole)].filter((h) => !htmlHashes(r.html!).has(h));
        if (lost.length) throw new Error('AI가 정리하면서 첨부를 빠뜨려 결과를 버렸습니다. 다시 시도하세요.');
      }
      setResult({ action, ...r });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
      refresh();
    }
  };

  useEffect(() => {
    if (start) void run(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);

  const apply = (how: 'replace' | 'below' | 'all' | 'top' | 'end') => {
    if (!result?.html) return;
    const { from, to } = range.current;
    const chain = editor.chain().focus();
    if (how === 'all') chain.setContent(result.html, { emitUpdate: true }).focus('start').run();
    else if (how === 'top') chain.insertContentAt(0, result.html).run();
    else if (how === 'end') chain.insertContentAt(editor.state.doc.content.size, result.html).run();
    else if (how === 'replace') chain.insertContentAt({ from, to }, result.html).run();
    else if (from === to && result.action === 'continue') chain.insertContentAt(editor.state.doc.content.size, result.html).run();
    else chain.insertContentAt(to, result.html).run();
    onClose();
  };

  const copy = async () => {
    const text = result?.text ?? new DOMParser().parseFromString(result?.html ?? '', 'text/html').body.innerText;
    await navigator.clipboard?.writeText(text).catch(() => {});
  };

  const noteActions: AiAction[] = ['cleanup', 'summary', 'meeting', 'actions', 'continue', 'title'];

  return (
    <div className="absolute right-4 top-3 z-30 flex max-h-[calc(100%-24px)] w-[380px] flex-col overflow-hidden rounded-xl bg-app shadow-pop ring-1 ring-line" role="dialog" aria-label="AI 편집">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <Sparkles size={16} className="text-primary" />
        <span className="flex-1 text-[14px] font-semibold text-ink">AI 편집</span>
        <span className="text-[11px] text-ink-3">{hasSel ? '고른 글' : '노트 전체'}{status?.dailyLimit ? ` · 오늘 ${status.usedToday}/${status.dailyLimit}` : ''}</span>
        <button onClick={onClose} aria-label="AI 편집 닫기" className="rounded-full p-1 text-ink-2 hover:bg-surface"><X size={16} /></button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {busy && (
          <div className="flex items-center gap-2 px-4 py-6 text-[13px] text-ink-2"><Loader2 size={16} className="animate-spin" /> AI가 {AI_LABEL[busy]} 중입니다…</div>
        )}
        {error && !busy && <div className="mx-4 my-3 rounded-lg bg-surface px-3 py-2 text-[13px] text-danger" role="alert">{error}</div>}

        {result && !busy && (
          <div className="px-4 py-3">
            <div className="mb-1 text-[12px] font-semibold text-ink-3">{AI_LABEL[result.action]} 결과</div>
            {result.text != null ? (
              <div className="rounded-lg bg-surface px-3 py-2 text-[15px] font-semibold text-ink">{result.text}</div>
            ) : (
              // 서버가 허용 목록으로 거른 HTML (스크립트·이벤트 속성·위험한 링크 제거됨)
              <div className="sn-prose !min-h-0 max-h-[340px] overflow-y-auto rounded-lg bg-surface px-3 py-2 text-[14px]" aria-label="AI 결과" dangerouslySetInnerHTML={{ __html: result.html ?? '' }} />
            )}
            <div className="mt-3 flex flex-wrap gap-1.5">
              {result.text != null ? (
                <Btn primary onClick={() => { onTitle(result.text!); onClose(); }}><Check size={14} /> 제목으로 쓰기</Btn>
              ) : result.action === 'meeting' && !hasSel ? (
                <>
                  <Btn primary onClick={() => apply('top')}><Check size={14} /> 노트 맨 위에 넣기</Btn>
                  <Btn onClick={() => apply('end')}><CornerDownLeft size={14} /> 끝에 넣기</Btn>
                </>
              ) : result.action === 'cleanup' ? (
                <Btn primary onClick={() => apply('all')}><Check size={14} /> 노트에 적용</Btn>
              ) : hasSel ? (
                <>
                  <Btn primary onClick={() => apply('replace')}><Check size={14} /> 바꾸기</Btn>
                  <Btn onClick={() => apply('below')}><CornerDownLeft size={14} /> 아래에 넣기</Btn>
                </>
              ) : (
                <Btn primary onClick={() => apply('below')}><CornerDownLeft size={14} /> {result.action === 'continue' ? '끝에 넣기' : '커서 자리에 넣기'}</Btn>
              )}
              <Btn onClick={copy}><Copy size={14} /> 복사</Btn>
              <Btn onClick={() => last.current && void run(last.current.action, last.current.instruction)}><RotateCcw size={14} /> 다시</Btn>
            </div>
            {result.action === 'cleanup' && <p className="mt-2 text-[12px] text-ink-3">적용한 뒤에도 실행 취소(⌘Z / Ctrl+Z)나 노트 기록으로 되돌릴 수 있습니다.</p>}
          </div>
        )}

        {!busy && !result && (
          <div className="py-2">
            {hasSel ? (
              AI_EDIT_GROUPS.map((g) => (
                <div key={g.title}>
                  <div className="px-4 pb-1 pt-2 text-[12px] font-semibold text-ink-3">{g.title}</div>
                  {g.items.map((it) => <Item key={it.action} onClick={() => void run(it.action)}>{it.label}</Item>)}
                </div>
              ))
            ) : (
              <>
                <div className="px-4 pb-1 pt-2 text-[12px] font-semibold text-ink-3">노트 전체</div>
                {noteActions.map((a) => <Item key={a} onClick={() => void run(a)}>{a === 'summary' ? '노트 요약' : a === 'actions' ? '노트에서 할 일 뽑기' : AI_LABEL[a]}</Item>)}
                <p className="px-4 pt-2 text-[12px] text-ink-3">글을 고른 뒤 열면 요약·다듬기·번역 같은 메뉴가 나옵니다.</p>
              </>
            )}
            {prompts.length > 0 && (
              <div>
                <div className="px-4 pb-1 pt-2 text-[12px] font-semibold text-ink-3">저장한 프롬프트</div>
                {prompts.map((p) => <Item key={p.id} onClick={() => void run('custom', p.text)}>{p.name}</Item>)}
              </div>
            )}
          </div>
        )}
      </div>

      {!busy && (
        <form
          className="flex items-center gap-2 border-t border-line px-3 py-2"
          onSubmit={(e) => { e.preventDefault(); if (instruction.trim()) void run('custom', instruction.trim()); }}
        >
          <input
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder={hasSel ? '고른 글을 어떻게 바꿀까요?' : '노트로 무엇을 할까요?'}
            aria-label="AI에게 시키기"
            className="h-8 min-w-0 flex-1 rounded-lg bg-surface px-3 text-[13px] text-ink outline-none placeholder:text-ink-3 focus:ring-1 focus:ring-accent"
          />
          <button type="button" title="이 지시를 프롬프트로 저장" aria-label="프롬프트로 저장" disabled={!instruction.trim()} onClick={() => {
            const text = instruction.trim();
            void saveSettings((c) => ({ ...c, prompts: upsertPrompt(c.prompts, { name: text.slice(0, 20), text }) }));
          }} className="h-8 rounded-lg border border-line px-2 text-[12px] text-ink-2 hover:bg-surface disabled:opacity-40">저장</button>
          <button type="submit" disabled={!instruction.trim()} className="h-8 rounded-lg bg-primary px-3 text-[13px] font-semibold text-on-primary disabled:opacity-50">보내기</button>
        </form>
      )}
    </div>
  );
}

function Item({ onClick, children }: { onClick(): void; children: string }) {
  return (
    <button onClick={onClick} className="mx-2 block w-[calc(100%-16px)] rounded-md px-2 py-1.5 text-left text-[14px] text-ink-menu hover:bg-surface">
      {children}
    </button>
  );
}

function Btn({ onClick, primary, children }: { onClick(): void; primary?: boolean; children: ReactNode }) {
  return (
    <button onClick={onClick} className={`flex h-8 items-center gap-1 rounded-full px-3 text-[13px] font-medium ${primary ? 'bg-primary font-semibold text-on-primary' : 'border border-line text-ink hover:bg-surface'}`}>
      {children}
    </button>
  );
}
