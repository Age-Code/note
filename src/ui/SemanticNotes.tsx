/**
 * 의미 검색 결과('뜻이 비슷한 노트')와 편집기 아래 '관련 노트'.
 * 서버(server/app/semantic.py)에 로그인했을 때만 보인다. 임베딩 설정이 없으면 서버가 표현이 비슷한 노트를 찾는다.
 */
import { useEffect, useState } from 'react';
import { Orbit } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { SEMANTIC_LABEL, type SemanticResult } from '../core/semantic';
import { db } from '../db/db';
import { getSession, semanticApi } from '../db/server';

/** 검색 목록 위: 단어가 정확히 맞지 않아도 비슷한 노트 (일반 검색 결과에 이미 있는 것은 뺀다) */
export function SemanticSearchCard({ query, shown, onOpen }: { query: string; shown: Set<string>; onOpen(guid: string): void }) {
  const [res, setRes] = useState<SemanticResult | null>(null);
  const q = query.replace(/\b[a-z]+:("[^"]*"|\S+)/gi, ' ').replace(/[-"*]/g, ' ').trim();
  useEffect(() => {
    setRes(null);
    if (!getSession() || q.length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      semanticApi.search(q, 10).then((r) => live && setRes(r), () => live && setRes(null));
    }, 450);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  const local = useLiveQuery(async () => {
    const g = res?.results.map((r) => r.guid) ?? [];
    return new Set((await db.notes.bulkGet(g)).filter((n) => n?.active).map((n) => n!.guid));
  }, [res]);
  const extra = (res?.results ?? []).filter((r) => !shown.has(r.guid) && local?.has(r.guid)).slice(0, 5);
  if (!res || !extra.length) return null;
  return (
    <div className="mx-3 mb-2 rounded-lg border border-line bg-editor px-3 py-2" aria-label={SEMANTIC_LABEL[res.mode]}>
      <div className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold text-ink-2"><Orbit size={13} className="text-accent" /> {SEMANTIC_LABEL[res.mode]}</div>
      {extra.map((r) => (
        <button key={r.guid} onClick={() => onOpen(r.guid)} className="block w-full rounded-md px-1.5 py-1 text-left hover:bg-surface">
          <div className="truncate text-[13px] font-medium text-ink">{r.title || '제목 없음'}</div>
          {r.snippet && <div className="truncate text-[12px] text-ink-3">{r.snippet}</div>}
        </button>
      ))}
    </div>
  );
}

/** 편집기 아래: 이 노트와 비슷한 노트 (노트가 서버에 올라간 뒤 usn이 바뀔 때마다 다시 묻는다) */
export function RelatedNotes({ guid, usn, onOpen }: { guid: string; usn: number; onOpen(guid: string): void }) {
  const [res, setRes] = useState<SemanticResult | null>(null);
  useEffect(() => {
    if (!getSession() || usn <= 0) return setRes(null);
    let live = true;
    const t = setTimeout(() => semanticApi.related(guid, 5).then((r) => live && setRes(r), () => live && setRes(null)), 800);
    return () => { live = false; clearTimeout(t); };
  }, [guid, usn]);
  const local = useLiveQuery(async () => {
    const g = res?.results.map((r) => r.guid) ?? [];
    return (await db.notes.bulkGet(g)).filter((n) => n?.active).map((n) => n!);
  }, [res]);
  if (!res || !local?.length) return null;
  return (
    <section className="mt-6 border-t border-line pt-3" aria-label="관련 노트">
      <div className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-ink-2"><Orbit size={14} /> 관련 노트</div>
      <div className="flex flex-wrap gap-1.5">
        {local.map((n) => (
          <button key={n.guid} onClick={() => onOpen(n.guid)} className="max-w-[260px] truncate rounded-full border border-line px-3 py-1 text-[13px] text-ink hover:bg-surface">
            {n.title || '제목 없음'}
          </button>
        ))}
      </div>
    </section>
  );
}
