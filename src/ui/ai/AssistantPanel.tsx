/**
 * AI 비서 (명세 AI Assistant): 내 노트를 바탕으로 묻고 답하는 대화 창. 오른쪽에 붙는 패널.
 * - 지금 보는 노트를 같이 보낼 수 있다 ('이 노트도 보기')
 * - 답에 쓴 노트를 눌러 연다, 답을 새 노트로 저장한다
 * - 저장한 프롬프트를 눌러 입력 칸에 넣고, 'AI가 기억할 것'을 늘 같이 보낸다
 * 대화는 앱을 닫기 전까지만 남는다 (서버에 쌓지 않음).
 */
import { useEffect, useRef, useState } from 'react';
import { Bot, Brain, Copy, FilePlus2, Loader2, Send, Trash2, X } from 'lucide-react';
import type { ChatMessage } from '../../core/ai';
import { addMemory } from '../../core/settings';
import { textToDoc } from '../../core/textDoc';
import { aiApi, getSession } from '../../db/server';
import { repo } from '../../db/repo';
import { saveSettings, useAppSettings } from '../Settings';
import { useAi } from './AiContext';

// 대화는 로그인한 사람별로만 남긴다 — 로그아웃 뒤 같은 기기의 다른 계정에 보이지 않게
let kept: { who: string | null; msgs: ChatMessage[] } = { who: null, msgs: [] };
const keptFor = (who: string | null) => (kept.who === who ? kept.msgs : (kept = { who, msgs: [] }).msgs);

const firstLine = (s: string) => s.replace(/[#*>`-]/g, '').trim().split('\n')[0].slice(0, 60);

export function AssistantPanel({ noteGuid, onOpenNote, onClose, docked, initial }: { noteGuid: string | null; onOpenNote(guid: string): void; onClose(): void; /** 넓은 화면: 오른쪽에 붙어 나머지 화면을 밀어낸다 (겹치지 않음) */ docked?: boolean; /** 검색 창 'AI 비서에게 묻기'에서 넘겨받은 질문 */ initial?: string }) {
  const settings = useAppSettings();
  const { refresh } = useAi();
  const [msgs, setMsgs] = useState<ChatMessage[]>(() => keptFor(getSession()?.user.id ?? null));
  const [input, setInput] = useState(initial ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [withNote, setWithNote] = useState(true);
  const [memOpen, setMemOpen] = useState(false);
  const [memInput, setMemInput] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const memory = settings.aiMemory ?? [];
  const prompts = settings.prompts ?? [];

  useEffect(() => { kept = { who: getSession()?.user.id ?? null, msgs }; }, [msgs]);
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' }); }, [msgs, busy]);
  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 2500);
    return () => window.clearTimeout(t);
  }, [notice]);

  const send = async (text = input) => {
    const q = text.trim();
    if (!q || busy) return;
    const next = [...msgs, { role: 'user' as const, content: q }];
    setMsgs(next);
    setInput('');
    setBusy(true);
    setError(null);
    try {
      const r = await aiApi.chat(next, { noteGuid: withNote ? noteGuid : null, memory });
      setMsgs([...next, { role: 'assistant', content: r.answer, sources: r.sources }]);
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setMsgs(msgs);
      setInput(q);
    } finally {
      setBusy(false);
    }
  };

  const saveAsNote = async (m: ChatMessage, i: number) => {
    const q = msgs[i - 1]?.role === 'user' ? msgs[i - 1].content : '';
    const n = await repo.createNote(undefined, { title: firstLine(q) || 'AI 비서 답', content: textToDoc(m.content) });
    setNotice('새 노트로 저장했습니다.');
    onOpenNote(n.guid);
  };

  const remember = (fact: string) => {
    void saveSettings((c) => ({ ...c, aiMemory: addMemory(c.aiMemory, fact) }));
    setMemInput('');
  };

  return (
    <aside role="dialog" aria-label="AI 비서" className={docked ? 'my-1.5 mr-1.5 flex w-[386px] shrink-0 flex-col overflow-hidden rounded-lg border border-line/70 bg-editor text-ink' : 'fixed inset-y-0 right-0 z-[60] flex w-[400px] max-w-full flex-col border-l border-line bg-app text-ink shadow-pop'}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <header className="flex h-[52px] shrink-0 items-center gap-2 border-b border-line px-4">
        <Bot size={18} className="text-primary" />
        <h2 className="flex-1 text-[15px] font-semibold">AI 비서</h2>
        <button title="AI가 기억할 것" aria-label="AI가 기억할 것" aria-pressed={memOpen} onClick={() => setMemOpen((o) => !o)} className={`rounded-md p-1.5 hover:bg-surface ${memOpen ? 'text-primary' : 'text-ink-2'}`}><Brain size={16} /></button>
        <button title="새 대화" aria-label="새 대화" disabled={!msgs.length || busy} onClick={() => { setMsgs([]); setError(null); }} className="rounded-md p-1.5 text-ink-2 hover:bg-surface disabled:opacity-40"><Trash2 size={16} /></button>
        <button aria-label="닫기" onClick={onClose} className="rounded-md p-1.5 text-ink-2 hover:bg-surface"><X size={16} /></button>
      </header>

      {memOpen && (
        <div className="max-h-[40%] shrink-0 overflow-y-auto border-b border-line bg-panel px-4 py-3">
          <div className="mb-1 text-[13px] font-semibold">AI가 기억할 것</div>
          <p className="mb-2 text-[12px] text-ink-3">대화할 때마다 같이 보냅니다. 내 모든 기기에 같이 적용됩니다.</p>
          <ul className="mb-2 space-y-1">
            {memory.map((m) => (
              <li key={m} className="flex items-start gap-2 text-[13px]">
                <span className="min-w-0 flex-1">{m}</span>
                <button aria-label={`'${m}' 잊기`} onClick={() => void saveSettings((c) => ({ ...c, aiMemory: (c.aiMemory ?? []).filter((x) => x !== m) }))} className="text-ink-3 hover:text-danger"><X size={13} /></button>
              </li>
            ))}
            {!memory.length && <li className="text-[12px] text-ink-3">아직 없습니다. 예: '나는 채식을 한다', '답은 짧게'</li>}
          </ul>
          <form onSubmit={(e) => { e.preventDefault(); remember(memInput); }} className="flex gap-2">
            <input value={memInput} onChange={(e) => setMemInput(e.target.value)} maxLength={300} placeholder="기억할 것 더하기" aria-label="기억할 것 더하기" className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-app px-2 text-[13px] outline-none focus:border-accent" />
            <button type="submit" disabled={!memInput.trim()} className="h-8 rounded-lg bg-primary px-3 text-[13px] font-semibold text-on-primary disabled:opacity-50">더하기</button>
          </form>
        </div>
      )}

      <div ref={listRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4" aria-live="polite">
        {!msgs.length && (
          <div className="mt-6 text-center text-[13px] leading-6 text-ink-3">
            내 노트를 바탕으로 묻고, 쓰고, 정리해 보세요.
            <div className="mt-3 flex flex-col items-center gap-1.5">
              {['지난주에 적은 회의에서 정한 일이 뭐였지?', '이 노트를 세 줄로 요약해 줘', '여행 준비물 목록을 만들어 줘'].map((s) => (
                <button key={s} onClick={() => void send(s)} className="rounded-full border border-line px-3 py-1 text-[12px] text-ink-2 hover:bg-surface">{s}</button>
              ))}
            </div>
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={m.role === 'user' ? 'flex justify-end' : ''}>
            {m.role === 'user' ? (
              <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-primary/10 px-3 py-2 text-[14px]">{m.content}</div>
            ) : (
              <div className="text-[14px] leading-6">
                <div className="whitespace-pre-wrap">{m.content}</div>
                {!!m.sources?.length && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {m.sources.map((s) => (
                      <button key={s.guid} onClick={() => onOpenNote(s.guid)} title="노트 열기" className="max-w-full truncate rounded-full border border-line px-2.5 py-0.5 text-[12px] text-link hover:bg-surface">📄 {s.title || '제목 없음'}</button>
                    ))}
                  </div>
                )}
                <div className="mt-1.5 flex gap-1 text-[12px] text-ink-3">
                  <button onClick={() => void saveAsNote(m, i)} className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-surface hover:text-ink"><FilePlus2 size={13} /> 노트로 저장</button>
                  <button onClick={() => void navigator.clipboard?.writeText(m.content).then(() => setNotice('복사했습니다.'), () => {})} className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-surface hover:text-ink"><Copy size={13} /> 복사</button>
                </div>
              </div>
            )}
          </div>
        ))}
        {busy && <div className="flex items-center gap-2 text-[13px] text-ink-3"><Loader2 size={14} className="animate-spin" /> 노트를 살펴보는 중…</div>}
        {error && <div role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-[13px] text-danger">{error}</div>}
      </div>

      <div className="shrink-0 border-t border-line px-3 pb-3 pt-2">
        {notice && <div role="status" className="mb-1 text-[12px] text-accent">{notice}</div>}
        {prompts.length > 0 && (
          <div className="mb-2 flex gap-1.5 overflow-x-auto pb-1" aria-label="저장한 프롬프트">
            {prompts.map((p) => (
              <button key={p.id} title={p.text} onClick={() => { setInput(p.text); inputRef.current?.focus(); }} className="shrink-0 rounded-full border border-line px-2.5 py-0.5 text-[12px] text-ink-2 hover:bg-surface">{p.name}</button>
            ))}
          </div>
        )}
        <form onSubmit={(e) => { e.preventDefault(); void send(); }} className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
            rows={2}
            maxLength={8000}
            placeholder="노트에 대해 물어보세요 (Shift+Enter 줄바꿈)"
            aria-label="AI 비서에게 묻기"
            className="max-h-40 min-h-[44px] min-w-0 flex-1 resize-none rounded-xl border border-line bg-editor px-3 py-2 text-[14px] outline-none focus:border-accent"
          />
          <button type="submit" aria-label="보내기" disabled={!input.trim() || busy} className="flex h-10 w-10 items-center justify-center rounded-full bg-primary text-on-primary disabled:opacity-50"><Send size={16} /></button>
        </form>
        <label className="mt-1.5 flex items-center gap-1.5 text-[12px] text-ink-3">
          <input type="checkbox" checked={withNote} disabled={!noteGuid} onChange={(e) => setWithNote(e.target.checked)} /> 지금 보는 노트도 같이 보기
        </label>
      </div>
    </aside>
  );
}
