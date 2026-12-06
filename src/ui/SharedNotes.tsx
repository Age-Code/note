/**
 * '나와 공유됨' 화면과 링크로 연 노트 페이지.
 * 공유된 노트는 이 기기에 저장하지 않고 서버에서 바로 읽고 쓴다(온라인 전용).
 */
import { useCallback, useEffect, useState } from 'react';
import { Loader2, LogOut, RotateCw, Share2, Users } from 'lucide-react';
import { canEdit, PERSON_LABEL, type LinkPermission, type Role, type ShareApi, type SharedListItem, type SharedNoteView } from '../core/sharing';
import { RemoteNoteEditor } from './RemoteNoteEditor';
import { ShareDialog } from './ShareDialog';
import { useDialogs } from './dialogs';
import { relTime } from './view';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function SharedPane({ api, myEmail, emailConfirmed = true }: { api: ShareApi; myEmail: string; emailConfirmed?: boolean }) {
  const [items, setItems] = useState<SharedListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ owner: string; guid: string } | null>(null);

  const load = useCallback(() => {
    setError(null);
    return api.sharedWithMe().then(setItems, (e) => setError(errText(e)));
  }, [api]);
  useEffect(() => {
    void load();
    const t = setInterval(() => !document.hidden && void load(), 30_000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    if (!selected && items?.[0]) setSelected({ owner: items[0].owner, guid: items[0].guid });
  }, [items, selected]);

  const current = items?.find((i) => i.owner === selected?.owner && i.guid === selected?.guid);

  return (
    <>
      <section className="flex w-[340px] shrink-0 flex-col border-r border-line max-lg:w-[280px]" aria-label="나와 공유된 노트">
        <div className="flex items-center px-5 pb-3 pt-5">
          <h1 className="flex-1 text-[20px] font-semibold text-ink">나와 공유됨</h1>
          <button onClick={() => load()} title="새로 고침" aria-label="새로 고침" className="rounded-full p-1.5 text-ink-2 hover:bg-surface"><RotateCw size={15} /></button>
        </div>
        <div className="flex-1 overflow-y-auto">
          {error ? (
            <p className="px-5 text-[13px] text-danger">{error}</p>
          ) : !items ? (
            <div className="flex justify-center py-8 text-ink-2"><Loader2 size={18} className="animate-spin" /></div>
          ) : items.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <Users size={28} className="mx-auto mb-3 text-ink-3" />
              <p className="text-[14px] font-semibold text-ink">아직 공유받은 노트가 없습니다</p>
              <p className="mt-2 text-[12px] leading-5 text-ink-2">
                {emailConfirmed
                  ? `다른 사람이 ${myEmail} 주소로 노트를 공유하면 여기에 보입니다.`
                  : `${myEmail} 이메일을 확인해야 공유받은 노트가 보입니다. 받은 편지함의 확인 메일을 열어 주세요(계정 메뉴에서 다시 보낼 수 있습니다).`}
              </p>
            </div>
          ) : (
            items.map((it) => {
              const active = it.owner === selected?.owner && it.guid === selected?.guid;
              return (
                <button
                  key={`${it.owner}/${it.guid}`}
                  onClick={() => setSelected({ owner: it.owner, guid: it.guid })}
                  className={`block w-full border-b border-line px-5 py-3 text-left ${active ? 'bg-surface' : 'hover:bg-surface/50'}`}
                >
                  <div className="truncate text-[14px] font-semibold text-ink">{it.title || '제목 없음'}</div>
                  <div className="mt-1 line-clamp-2 text-[13px] leading-5 text-ink-2">{it.snippet}</div>
                  <div className="mt-1.5 truncate text-[12px] text-ink-3">{it.ownerEmail} · {PERSON_LABEL[it.permission]} · {relTime(it.updated)}</div>
                </button>
              );
            })
          )}
        </div>
      </section>
      <div className="flex min-w-0 flex-1 bg-editor">
        {selected && current ? (
          <SharedNote key={`${selected.owner}/${selected.guid}`} api={api} owner={selected.owner} guid={selected.guid} myEmail={myEmail} onLeft={() => { setSelected(null); void load(); }} />
        ) : (
          <div className="flex flex-1 items-center justify-center text-[14px] text-ink-3">{items?.length ? '노트를 고르세요' : ''}</div>
        )}
      </div>
    </>
  );
}

function SharedNote({ api, owner, guid, myEmail, onLeft }: { api: ShareApi; owner: string; guid: string; myEmail: string; onLeft(): void }) {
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
      {data.permission !== 'owner' && (
        <button onClick={leave} className="flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] text-ink-2 hover:bg-surface"><LogOut size={14} /> 나가기</button>
      )}
    </header>
  );

  return (
    <>
      <RemoteNoteEditor
        note={data.note}
        editable={canEdit(data.permission)}
        save={(patch, usn) => api.save(owner, guid, patch, usn)}
        reload={async () => (await api.get(owner, guid)).note}
        header={header}
        files={{ kind: 'shared', owner, guid }}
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
