/**
 * '나와 공유됨' 화면과 링크로 연 노트 페이지.
 * 공유된 노트는 이 기기에 저장하지 않고 서버에서 바로 읽고 쓴다(온라인 전용).
 */
import { EmptySharedArt } from './EmptyArt';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, Loader2, LogOut, Plus, RotateCw, Share2, Users } from 'lucide-react';
import { canEdit, PERSON_LABEL, type LinkPermission, type Role, type ShareApi, type SharedListItem, type SharedNotebookItem, type SharedNotebookView, type SharedNoteView } from '../core/sharing';
import { newGuid } from '../core/id';
import { RemoteNoteEditor } from './RemoteNoteEditor';
import { ShareDialog } from './ShareDialog';
import { useDialogs } from './dialogs';
import { relTime } from './view';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Sel = { owner: string; guid: string; via?: string };
const nbKey = (owner: string, guid: string) => `${owner}/${guid}`;

export function SharedPane({ api, myEmail, emailConfirmed = true, initial }: { api: ShareApi; myEmail: string; emailConfirmed?: boolean; initial?: { owner: string; guid: string } }) {
  const { confirm, toast } = useDialogs();
  const [items, setItems] = useState<SharedListItem[] | null>(null);
  const [nbs, setNbs] = useState<SharedNotebookItem[]>([]);
  const [opened, setOpened] = useState<Record<string, SharedNotebookView | null>>({});
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Sel | null>(initial ?? null);
  const savedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const openedRef = useRef(opened);
  openedRef.current = opened;

  const loadNb = useCallback(async (owner: string, guid: string) => {
    try {
      const v = await api.notebook(owner, guid);
      setOpened((o) => (nbKey(owner, guid) in o ? { ...o, [nbKey(owner, guid)]: v } : o));
    } catch {
      setOpened((o) => { const n = { ...o }; delete n[nbKey(owner, guid)]; return n; });
    }
  }, [api]);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [notes, books] = await Promise.all([api.sharedWithMe(), api.notebooksWithMe()]);
      setItems(notes);
      setNbs(books);
      // 펼쳐 둔 노트북은 노트 목록도 새로
      await Promise.all(Object.keys(openedRef.current).map((k) => { const [o, g] = k.split('/'); return loadNb(o, g); }));
    } catch (e) {
      setError(errText(e));
    }
  }, [api, loadNb]);
  useEffect(() => {
    void load();
    const t = setInterval(() => !document.hidden && void load(), 30_000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    if (!selected && items?.[0]) setSelected({ owner: items[0].owner, guid: items[0].guid });
  }, [items, selected]);

  const toggle = (b: SharedNotebookItem) => {
    const k = nbKey(b.owner, b.guid);
    if (k in opened) {
      setOpened((o) => { const n = { ...o }; delete n[k]; return n; });
    } else {
      setOpened((o) => ({ ...o, [k]: null }));
      void loadNb(b.owner, b.guid);
    }
  };

  const createIn = async (b: SharedNotebookItem) => {
    try {
      const { guid } = await api.createInNotebook(b.owner, b.guid, newGuid());
      const k = nbKey(b.owner, b.guid);
      setOpened((o) => ({ ...o, [k]: o[k] ?? null }));
      await loadNb(b.owner, b.guid);
      setSelected({ owner: b.owner, guid, via: b.guid });
    } catch (e) {
      toast(errText(e));
    }
  };

  const leaveNb = async (b: SharedNotebookItem) => {
    if (!(await confirm({ title: '노트북 공유에서 나가기', body: `'${b.name}' 노트북과 그 안의 노트가 목록에서 사라집니다. 다시 보려면 소유자가 다시 초대해야 합니다.`, confirmText: '나가기', danger: true }))) return;
    try {
      await api.notebookRemove(b.owner, b.guid, myEmail);
      if (selected?.via === b.guid) setSelected(null);
      await load();
    } catch (e) {
      toast(errText(e));
    }
  };

  const inNotebook = selected?.via ? opened[nbKey(selected.owner, selected.via)]?.notes.some((n) => n.guid === selected.guid) : false;
  const current = selected && ((initial && selected.owner === initial.owner && selected.guid === initial.guid) || inNotebook || items?.some((i) => i.owner === selected.owner && i.guid === selected.guid));
  const empty = items && items.length === 0 && nbs.length === 0;
  const isSel = (owner: string, guid: string) => owner === selected?.owner && guid === selected?.guid;

  // Evernote: 공유받은 것이 없으면 판 전체 가운데에 그림과 안내만
  if (empty && !error && !initial) return (
    <section className="relative flex min-w-0 flex-1 flex-col" aria-label="나와 공유된 노트">
      <div className="flex items-center px-6 pt-5">
        <h1 className="flex-1 text-[22px] font-semibold leading-7 text-ink">나와 공유됨</h1>
        <button onClick={() => load()} title="새로 고침" aria-label="새로 고침" className="rounded-full p-1.5 text-ink-2 hover:bg-surface"><RotateCw size={15} /></button>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center px-6 pb-24 text-center">
        <EmptySharedArt className="h-[160px] w-[200px]" />
        <p className="mt-6 text-[14px] font-semibold text-ink">아직 공유된 것이 없어요</p>
        <p className="mt-1 max-w-[440px] text-[14px] leading-5 text-ink-2">
          {emailConfirmed
            ? '다른 사람이 나에게 공유한 노트와 노트북이 여기에 보입니다.'
            : `${myEmail} 이메일을 확인해야 공유받은 노트가 보입니다. 받은 편지함의 확인 메일을 열어 주세요(계정 메뉴에서 다시 보낼 수 있습니다).`}
        </p>
      </div>
    </section>
  );

  return (
    <>
      <section className="flex w-[340px] shrink-0 flex-col border-r border-line max-lg:w-[280px]" aria-label="나와 공유된 노트">
        <div className="flex items-center px-5 pb-3 pt-5">
          <h1 className="flex-1 text-[22px] font-semibold text-ink">나와 공유됨</h1>
          <button onClick={() => load()} title="새로 고침" aria-label="새로 고침" className="rounded-full p-1.5 text-ink-2 hover:bg-surface"><RotateCw size={15} /></button>
        </div>
        <div className="flex-1 overflow-y-auto">
          {error ? (
            <p className="px-5 text-[13px] text-danger">{error}</p>
          ) : !items ? (
            <div className="flex justify-center py-8 text-ink-2"><Loader2 size={18} className="animate-spin" /></div>
          ) : empty ? (
            <div className="px-6 py-12 text-center">
              <Users size={28} className="mx-auto mb-3 text-ink-3" />
              <p className="text-[14px] font-semibold text-ink">아직 공유받은 노트가 없습니다</p>
              <p className="mt-2 text-[12px] leading-5 text-ink-2">
                {emailConfirmed
                  ? `다른 사람이 ${myEmail} 주소로 노트나 노트북을 공유하면 여기에 보입니다.`
                  : `${myEmail} 이메일을 확인해야 공유받은 노트가 보입니다. 받은 편지함의 확인 메일을 열어 주세요(계정 메뉴에서 다시 보낼 수 있습니다).`}
              </p>
            </div>
          ) : (
            <>
              {nbs.length > 0 && <h2 className="px-5 pb-1 pt-2 text-[12px] font-semibold text-ink-2">노트북</h2>}
              {nbs.map((b) => {
                const k = nbKey(b.owner, b.guid);
                const open = k in opened;
                const view = opened[k];
                const writable = b.permission !== 'read';
                return (
                  <div key={k} className="border-b border-line">
                    <div className="group flex items-center gap-1 pr-3">
                      <button onClick={() => toggle(b)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 px-5 py-3 text-left hover:bg-surface/50">
                        {open ? <ChevronDown size={14} className="shrink-0 text-ink-2" /> : <ChevronRight size={14} className="shrink-0 text-ink-2" />}
                        <BookOpen size={15} className="shrink-0 text-ink-2" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14px] font-semibold text-ink">{b.name || '이름 없는 노트북'}</span>
                          <span className="block truncate text-[12px] text-ink-3">{b.ownerEmail} · {PERSON_LABEL[b.permission]}</span>
                        </span>
                      </button>
                      {writable && (
                        <button onClick={() => createIn(b)} title="이 노트북에 새 노트" aria-label={`${b.name}에 새 노트`} className="rounded-full p-1.5 text-ink-2 hover:bg-surface"><Plus size={15} /></button>
                      )}
                      <button onClick={() => leaveNb(b)} title="공유에서 나가기" aria-label={`${b.name} 공유에서 나가기`} className="rounded-full p-1.5 text-ink-2 hover:bg-surface"><LogOut size={14} /></button>
                    </div>
                    {open && (
                      view == null ? (
                        <div className="flex justify-center pb-3 text-ink-2"><Loader2 size={16} className="animate-spin" /></div>
                      ) : view.notes.length === 0 ? (
                        <p className="px-12 pb-3 text-[12px] text-ink-3">노트가 없습니다</p>
                      ) : (
                        view.notes.map((n) => (
                          <button
                            key={n.guid}
                            onClick={() => setSelected({ owner: b.owner, guid: n.guid, via: b.guid })}
                            className={`block w-full py-2 pl-12 pr-5 text-left ${isSel(b.owner, n.guid) ? 'bg-surface' : 'hover:bg-surface/50'}`}
                          >
                            <div className="truncate text-[13px] font-semibold text-ink">{n.title || '제목 없음'}</div>
                            {n.snippet && <div className="mt-0.5 truncate text-[12px] text-ink-2">{n.snippet}</div>}
                            <div className="mt-0.5 text-[11px] text-ink-3">{relTime(n.updated)}</div>
                          </button>
                        ))
                      )
                    )}
                  </div>
                );
              })}
              {nbs.length > 0 && items.length > 0 && <h2 className="px-5 pb-1 pt-4 text-[12px] font-semibold text-ink-2">노트</h2>}
              {items.map((it) => (
                <button
                  key={`${it.owner}/${it.guid}`}
                  onClick={() => setSelected({ owner: it.owner, guid: it.guid })}
                  className={`block w-full border-b border-line px-5 py-3 text-left ${isSel(it.owner, it.guid) && !selected?.via ? 'bg-surface' : 'hover:bg-surface/50'}`}
                >
                  <div className="truncate text-[14px] font-semibold text-ink">{it.title || '제목 없음'}</div>
                  <div className="mt-1 line-clamp-2 text-[13px] leading-5 text-ink-2">{it.snippet}</div>
                  <div className="mt-1.5 truncate text-[12px] text-ink-3">{it.ownerEmail} · {PERSON_LABEL[it.permission]} · {relTime(it.updated)}</div>
                </button>
              ))}
            </>
          )}
        </div>
      </section>
      <div className="flex min-w-0 flex-1 bg-editor">
        {selected && current ? (
          <SharedNote
            key={`${selected.owner}/${selected.guid}`}
            api={api}
            owner={selected.owner}
            guid={selected.guid}
            myEmail={myEmail}
            canLeave={!selected.via}
            onSaved={() => {
              // 목록의 제목·미리보기를 맞춘다 (잠깐 모아서 한 번)
              clearTimeout(savedTimer.current);
              const { owner, via } = selected;
              savedTimer.current = setTimeout(() => void (via ? loadNb(owner, via) : load()), 800);
            }}
            onLeft={() => { setSelected(null); void load(); }}
          />
        ) : (
          <div className="flex flex-1 items-center justify-center text-[14px] text-ink-3">{items?.length || nbs.length ? '노트를 고르세요' : ''}</div>
        )}
      </div>
    </>
  );
}

export function SharedNote({ api, owner, guid, myEmail, onLeft, canLeave = true, onSaved }: { api: ShareApi; owner: string; guid: string; myEmail: string; onLeft(): void; canLeave?: boolean; onSaved?(): void }) {
  const { confirm, toast } = useDialogs();
  const [data, setData] = useState<{ permission: Role; ownerEmail: string; note: SharedNoteView } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);

  useEffect(() => { api.get(owner, guid).then(setData, (e) => setError(errText(e))); }, [api, owner, guid]);

  if (error) return <Center>{error}</Center>;
  if (!data) return <Center><Loader2 size={20} className="animate-spin" /></Center>;
  if (!data.note.active) return <Center>소유자가 이 노트를 휴지통으로 옮겼습니다.</Center>;

  const leave = async () => {
    if (!(await confirm({ title: '공유에서 나가기', body: '이 노트가 목록에서 사라집니다. 다시 보려면 소유자가 다시 초대해야 합니다.', confirmText: '나가기', danger: true }))) return;
    try {
      await api.remove(owner, guid, myEmail);
      onLeft();
    } catch (e) {
      toast(errText(e));
    }
  };

  const header = (
    <header className="flex h-[52px] shrink-0 items-center gap-2 border-b border-line px-4">
      <div className="min-w-0 flex-1 truncate text-[13px] text-ink-2">
        {data.ownerEmail} 님의 노트 · {data.permission === 'owner' ? '내 노트' : PERSON_LABEL[data.permission]}
      </div>
      {(data.permission === 'full' || data.permission === 'owner') && (
        <button onClick={() => setSharing(true)} className="flex h-8 items-center gap-1.5 rounded-full bg-primary px-3.5 text-[13px] font-semibold text-on-primary"><Share2 size={14} /> 공유</button>
      )}
      {data.permission !== 'owner' && canLeave && (
        <button onClick={leave} className="flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] text-ink-2 hover:bg-surface"><LogOut size={14} /> 나가기</button>
      )}
    </header>
  );

  return (
    <>
      <RemoteNoteEditor
        note={data.note}
        editable={canEdit(data.permission)}
        save={async (patch, usn) => { const r = await api.save(owner, guid, patch, usn); if (r.ok) onSaved?.(); return r; }}
        reload={async () => (await api.get(owner, guid)).note}
        header={header}
        files={{ kind: 'shared', owner, guid }}
        history={{ owner, guid }}
        comments={{ owner, guid }}
      />
      {sharing && <ShareDialog api={api} owner={owner} guid={guid} title={data.note.title} onClose={() => setSharing(false)} />}
    </>
  );
}

/** 링크(?share=…)로 연 노트. 로그인하지 않아도 열린다. */
export function PublicNotePage({ api, token }: { api: ShareApi | null; token: string }) {
  const [data, setData] = useState<{ permission: LinkPermission; note: SharedNoteView } | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!api) return;
    api.publicGet(token).then(setData, (e) => setError(errText(e)));
  }, [api, token]);

  useEffect(() => {
    if (data?.note) document.title = `${data.note.title || '제목 없음'} · note`;
  }, [data?.note.title]);

  const openApp = () => { location.href = location.origin + location.pathname; };

  const body = !api ? (
    <Center>서버가 설정되지 않아 공유 링크를 열 수 없습니다.</Center>
  ) : error ? (
    <Center>{error}</Center>
  ) : data === undefined ? (
    <Center><Loader2 size={20} className="animate-spin" /></Center>
  ) : data === null ? (
    <Center>
      <div className="text-center">
        <p className="text-[16px] font-semibold text-ink">노트를 열 수 없습니다</p>
        <p className="mt-2 text-[13px] text-ink-2">링크가 잘못됐거나, 소유자가 공유를 끄거나 노트를 지웠습니다.</p>
      </div>
    </Center>
  ) : (
    <RemoteNoteEditor
      note={data.note}
      editable={data.permission === 'edit'}
      save={(patch, usn) => api.publicSave(token, patch, usn)}
      reload={async () => (await api.publicGet(token))?.note ?? null}
      files={{ kind: 'public', token }}
    />
  );

  return (
    <div className="flex h-full flex-col bg-app">
      <header className="flex h-12 shrink-0 items-center gap-2 px-4">
        <img src="/logo.svg" alt="" className="h-6 w-6" />
        <span className="text-[15px] font-semibold text-ink">note</span>
        <span className="ml-2 rounded-full bg-surface px-2.5 py-0.5 text-[12px] text-ink-2">
          {data?.permission === 'edit' ? '링크로 공유됨 · 편집 가능' : data?.permission === 'view' ? '링크로 공유됨 · 보기 전용' : '공유 링크'}
        </span>
        <button onClick={openApp} className="ml-auto h-8 rounded-full border border-line px-3.5 text-[13px] text-ink hover:bg-surface">내 노트 열기</button>
      </header>
      <main className="mx-2 mb-2 flex min-h-0 flex-1 overflow-hidden rounded-lg bg-editor shadow-pop">{body}</main>
    </div>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 items-center justify-center px-6 text-[14px] text-ink-2">{children}</div>;
}
