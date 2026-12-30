/**
 * 일기 공유 링크(?diary=…)로 연 화면. 로그인 없이 읽기만: 날짜순 여행기 + (좌표가 있으면) 지도.
 * 비밀번호가 걸린 링크는 먼저 비밀번호를 묻는다.
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Lock } from 'lucide-react';
import { ApiError } from '../../core/api';
import { autoTitle, formatDiaryDate, hasCoords, normalizeDiary, type DiaryNote } from '../../core/diary';
import { DiaryLine } from './DiaryLine';
import { diaryPublicApi, type DiaryPublicEntry } from '../../db/server';
import { renderNoteBody } from '../exportHtml';

const DiaryMap = lazy(() => import('./DiaryMap'));

type State = { kind: 'loading' } | { kind: 'password'; error?: string } | { kind: 'error'; text: string } | { kind: 'ok'; title: string; key: string; entries: DiaryPublicEntry[] };

const asNote = (e: DiaryPublicEntry) => ({ ...e, notebookGuid: '', contentText: '', contentHash: '', contentLength: 0, created: 0, updated: 0, deleted: null, active: true, tagGuids: [], attributes: {}, hasTodo: false, hasCheckedTodo: false, hasUncheckedTodo: false, usn: 0, dirty: false }) as unknown as DiaryNote;
const titleOf = (n: { title: string; diary: DiaryNote['diary'] }) => n.title || autoTitle(n.diary) || '일기';

export function DiaryPublicPage({ token }: { token: string }) {
  const [st, setSt] = useState<State>({ kind: 'loading' });
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const open = async (password?: string) => {
    setBusy(true);
    try {
      const r = await diaryPublicApi.open(token, password);
      // 받은 일기 칸은 모양이 맞는 것만 (형식이 틀린 칸에 화면이 멈추지 않게)
      const entries = (Array.isArray(r.entries) ? r.entries : []).flatMap((e) => {
        const diary = normalizeDiary(e?.diary);
        return diary ? [{ ...e, title: typeof e.title === 'string' ? e.title : '', tags: Array.isArray(e.tags) ? e.tags.filter((t) => typeof t === 'string') : [], diary }] : [];
      });
      setSt({ kind: 'ok', title: typeof r.title === 'string' ? r.title : '', key: r.key, entries });
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 401) setSt({ kind: 'password', error: password ? (e as Error).message : undefined });
      else if (status === 429) setSt({ kind: 'password', error: (e as Error).message });
      else setSt({ kind: 'error', text: status === 404 ? '링크가 없거나 공유가 꺼졌습니다.' : (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => { void open(); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (st.kind === 'ok') document.title = `${st.title} · note`; }, [st]);

  return (
    <div className="flex h-full flex-col bg-app">
      <header className="flex h-12 shrink-0 items-center gap-2 px-4">
        <img src="/logo.svg" alt="" className="h-6 w-6" />
        <span className="text-[15px] font-semibold text-ink">note</span>
        <span className="ml-2 rounded-full bg-surface px-2.5 py-0.5 text-[12px] text-ink-2">공유된 일기 · 보기 전용</span>
      </header>
      <main className="mx-2 mb-2 flex min-h-0 flex-1 overflow-hidden rounded-lg bg-editor shadow-pop">
        {st.kind === 'loading' ? (
          <Center><Loader2 size={20} className="animate-spin" /></Center>
        ) : st.kind === 'error' ? (
          <Center><div className="text-center"><p className="text-[16px] font-semibold text-ink">일기를 열 수 없습니다</p><p className="mt-2 text-[13px] text-ink-2">{st.text}</p></div></Center>
        ) : st.kind === 'password' ? (
          <Center>
            <form className="w-[300px] text-center" onSubmit={(e) => { e.preventDefault(); if (pw) void open(pw); }}>
              <Lock size={22} className="mx-auto text-ink-2" />
              <p className="mt-3 text-[15px] font-semibold text-ink">비밀번호가 걸린 일기입니다</p>
              <input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} aria-label="비밀번호" placeholder="비밀번호"
                className="mt-3 h-10 w-full rounded-lg border border-line bg-transparent px-3 text-[14px] text-ink outline-none focus:border-accent" />
              {st.error && <p className="mt-2 text-[12.5px] text-danger">{st.error}</p>}
              <button disabled={busy || !pw} className="mt-3 h-9 w-full rounded-full bg-primary text-[13.5px] font-medium text-on-primary disabled:opacity-60">{busy ? '여는 중…' : '열기'}</button>
            </form>
          </Center>
        ) : (
          <Book token={token} title={st.title} k={st.key} entries={st.entries} />
        )}
      </main>
    </div>
  );
}

function Book({ token, title, k, entries }: { token: string; title: string; k: string; entries: DiaryPublicEntry[] }) {
  const notes = useMemo(() => entries.map(asNote), [entries]);
  const geo = notes.some((n) => hasCoords(n.diary));
  const [map, setMap] = useState(false);
  const refs = useRef(new Map<string, HTMLElement>());
  const fileUrl = (h: string) => diaryPublicApi.fileUrl(token, h, k);
  const range = entries.length ? [formatDiaryDate(entries[0].diary.occurredAt, false), formatDiaryDate(entries[entries.length - 1].diary.occurredAt, false)] : [];
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-[760px] px-6 pb-24 pt-8 max-sm:px-4">
        <h1 className="text-[28px] font-semibold leading-9 text-ink">{title}</h1>
        <p className="mt-1 text-[13px] text-ink-2">{range[0] === range[1] ? range[0] : `${range[0]} ~ ${range[1]}`} · 일기 {entries.length}개</p>
        {geo && (
          <div className="mt-4">
            <button onClick={() => setMap((m) => !m)} className="h-8 rounded-full border border-line px-3 text-[13px] text-ink hover:bg-surface">{map ? '지도 닫기' : '지도로 보기'}</button>
            {map && (
              <div className="mt-2 flex h-[360px]">
                <Suspense fallback={<p className="p-3 text-[13px] text-ink-3">지도를 불러오는 중…</p>}>
                  <DiaryMap list={notes} selected={null} title={titleOf} thumb={async (h) => fileUrl(h)} onOpen={(g) => refs.current.get(g)?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />
                </Suspense>
              </div>
            )}
          </div>
        )}
        {entries.map((e) => <Entry key={e.guid} e={e} fileUrl={fileUrl} refFn={(el) => { if (el) refs.current.set(e.guid, el); }} />)}
      </div>
    </div>
  );
}

function Entry({ e, fileUrl, refFn }: { e: DiaryPublicEntry; fileUrl(h: string): string; refFn(el: HTMLElement | null): void }) {
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    void renderNoteBody(e.content, 'blob', fileUrl).then((el) => { if (alive && body.current) body.current.replaceChildren(...el.childNodes); });
    return () => { alive = false; };
  }, [e.content]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = e.diary;
  return (
    <article ref={refFn} className="mt-10 scroll-mt-4 border-t border-line pt-8 first-of-type:border-0">
      <h2 className="text-[22px] font-semibold leading-8 text-ink">{titleOf(e)}</h2>
      <DiaryLine d={d} className="mt-1">
        {e.tags.map((t) => <span key={t} className="rounded-full bg-surface px-2 py-0.5 text-[12px]">#{t}</span>)}
      </DiaryLine>
      <div ref={body} className="sn-prose mt-4 text-[15px] leading-7 text-ink [&_img]:rounded-lg" />
    </article>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 items-center justify-center px-6 text-[14px] text-ink-2">{children}</div>;
}
