/**
 * AI 검색 (명세 ③ 검색: Standard │ AI-Powered). 일반 검색 결과 위에 'AI로 찾기'를 두고,
 * 누르면 서버가 질문 뜻에 맞는 노트를 골라 짧은 답과 함께 돌려준다. 단어가 정확히 맞지 않아도 찾는다.
 */
import { Loader2, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AiSearchResult } from '../../core/ai';
import { aiApi } from '../../db/server';
import { useAi } from './AiContext';

export function AiSearchCard({ query, onOpen, exists }: { query: string; onOpen(guid: string): void; exists(guid: string): boolean }) {
  const { on, refresh } = useAi();
  const enabled = on.search;
  const [state, setState] = useState<{ q: string; busy: boolean; result?: AiSearchResult; error?: string } | null>(null);
  useEffect(() => setState(null), [query]);
  if (!enabled || !query.trim()) return null;

  const run = async () => {
    setState({ q: query, busy: true });
    try {
      const result = await aiApi.search(query);
      setState({ q: query, busy: false, result });
    } catch (e) {
      setState({ q: query, busy: false, error: e instanceof Error ? e.message : String(e) });
    } finally {
      refresh();
    }
  };

  return (
    <div className="mx-3 mb-2 rounded-lg border border-line bg-editor px-3 py-2" aria-label="AI 검색">
      {!state && (
        <button onClick={run} className="flex w-full items-center gap-2 text-left text-[13px] text-ink">
          <Sparkles size={15} className="shrink-0 text-primary" />
          <span className="min-w-0 flex-1 truncate">AI로 찾기 <span className="text-ink-3">— 뜻으로 찾고 답도 알려 줍니다</span></span>
        </button>
      )}
      {state?.busy && <div className="flex items-center gap-2 py-1 text-[13px] text-ink-2"><Loader2 size={14} className="animate-spin" /> 노트를 읽고 찾는 중…</div>}
      {state?.error && (
        <div className="py-1 text-[13px]">
          <span className="text-danger">{state.error}</span>{' '}
          <button onClick={run} className="text-link hover:underline">다시</button>
        </div>
      )}
      {state?.result && (
        <div>
          <div className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold text-ink-3"><Sparkles size={13} className="text-primary" /> AI 검색</div>
          {state.result.answer && <p className="mb-2 text-[13px] leading-5 text-ink">{state.result.answer}</p>}
          {state.result.results.length > 0 && (
            <ul className="flex flex-col gap-1">
              {state.result.results.map((r) => (
                <li key={r.guid}>
                  <button
                    disabled={!exists(r.guid)}
                    onClick={() => onOpen(r.guid)}
                    className="w-full rounded-md px-2 py-1 text-left hover:bg-surface disabled:opacity-50"
                    title={exists(r.guid) ? undefined : '이 기기에 아직 없는 노트입니다 (동기화 뒤 열 수 있음)'}
                  >
                    <span className="block truncate text-[13px] font-semibold text-ink">{r.title}</span>
                    {r.reason && <span className="block truncate text-[12px] text-ink-2">{r.reason}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
