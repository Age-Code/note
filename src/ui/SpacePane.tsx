/**
 * 스페이스 화면: 왼쪽은 설명·고정 노트·노트북·최근 노트·멤버, 오른쪽은 고른 노트.
 * 남의 노트는 서버에서 바로 열고(공유 노트와 같은 편집기), 내 노트는 내 노트 목록에서 연다.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, Boxes, ChevronDown, ChevronRight, Loader2, LogOut, Pencil, Pin, PinOff, Plus, RotateCw, Trash2, UserPlus, X } from 'lucide-react';
import { db } from '../db/db';
import { newGuid } from '../core/id';
import type { PersonPermission, ShareApi } from '../core/sharing';
import { canEditSpace, canManageSpace, SPACE_ROLE_LABEL, type SpaceDetail, type SpaceNoteItem, type SpacesApi } from '../core/spaces';
import { SharedNote } from './SharedNotes';
import { useDialogs } from './dialogs';
import { relTime } from './view';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Sel = { owner: string; guid: string };

export function SpacePane({ api, shareApi, id, me, myEmail, onOpenMine, onChanged, onGone, beforeAddNotebook }: {
  api: SpacesApi;
  shareApi: ShareApi;
  id: string;
  me: string;
  myEmail: string;
  onOpenMine(guid: string): void;
  /** 이름·멤버 수 등이 바뀌었을 때 (사이드바 목록 새로) */
  onChanged(): void;
  /** 지웠거나 나갔을 때 */
  onGone(): void;
  /** 내 노트북을 넣기 전에 서버로 올리기 */
  beforeAddNotebook(): Promise<void>;
}) {
  const { prompt, confirm, toast } = useDialogs();
  const [data, setData] = useState<SpaceDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<Sel | null>(null);
  const [openNbs, setOpenNbs] = useState<Record<string, { guid: string; title: string; updated: number }[] | null>>({});
  const [adding, setAdding] = useState(false);
  const [inviting, setInviting] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api.get(id));
      setError(null);
    } catch (e) {
      setError(errText(e));
    }
  }, [api, id]);
  useEffect(() => {
    setData(null);
    setSel(null);
    setOpenNbs({});
    void load();
    const t = setInterval(() => !document.hidden && void load(), 30_000);
    return () => clearInterval(t);
  }, [load]);

  const run = async (f: () => Promise<unknown>, changed = false) => {
    try {
      await f();
      await load();
      if (changed) onChanged();
    } catch (e) {
      toast(errText(e));
    }
  };

  const open = (n: { owner: string; guid: string }) => (n.owner === me ? onOpenMine(n.guid) : setSel({ owner: n.owner, guid: n.guid }));

  const toggleNb = async (owner: string, guid: string) => {
    const k = `${owner}/${guid}`;
    if (k in openNbs) {
      setOpenNbs((o) => { const n = { ...o }; delete n[k]; return n; });
      return;
    }
    setOpenNbs((o) => ({ ...o, [k]: null }));
    try {
      const v = await shareApi.notebook(owner, guid);
      setOpenNbs((o) => ({ ...o, [k]: v.notes }));
    } catch (e) {
      toast(errText(e));
      setOpenNbs((o) => { const n = { ...o }; delete n[k]; return n; });
    }
  };

  if (error) return <div className="flex flex-1 items-center justify-center p-8 text-[14px] text-danger">{error}</div>;
  if (!data) return <div className="flex flex-1 items-center justify-center text-ink-2"><Loader2 size={20} className="animate-spin" /></div>;

  const manage = canManageSpace(data.role);
  const edit = canEditSpace(data.role);
  const pinned = new Set(data.pins.map((p) => `${p.owner}/${p.guid}`));

  const rename = async () => {
    const n = await prompt({ title: '스페이스 이름', initial: data.name });
    if (n != null) void run(() => api.update(id, { name: n }), true);
  };
  const describe = async () => {
    const d = await prompt({ title: '스페이스 설명', label: '이 스페이스가 무엇을 위한 곳인지 (멤버 모두에게 보임)', initial: data.description });
    if (d != null) void run(() => api.update(id, { description: d }), true);
  };
  const remove = async () => {
    if (!(await confirm({ title: `'${data.name}' 스페이스 삭제`, body: '스페이스만 지워집니다. 안에 넣은 노트북과 노트는 각 주인에게 그대로 남고, 멤버는 더 이상 볼 수 없습니다.', confirmText: '삭제', danger: true }))) return;
    try { await api.remove(id); onChanged(); onGone(); } catch (e) { toast(errText(e)); }
  };
  const leave = async () => {
    if (!(await confirm({ title: '스페이스에서 나가기', body: '이 스페이스와 그 안의 노트북이 더 이상 보이지 않습니다. 다시 들어오려면 초대를 받아야 합니다.', confirmText: '나가기', danger: true }))) return;
    try { await api.removeMember(id, myEmail); onChanged(); onGone(); } catch (e) { toast(errText(e)); }
  };
  const newNoteIn = async (owner: string, nb: string) => {
    try {
      const { guid } = await shareApi.createInNotebook(owner, nb, newGuid());
      await load();
      setOpenNbs((o) => { const n = { ...o }; delete n[`${owner}/${nb}`]; return n; });
      setSel({ owner, guid });
    } catch (e) {
      toast(errText(e));
    }
  };

  const noteRow = (n: SpaceNoteItem | (SpaceNoteItem & { notebook?: string }), indent = false) => {
    const k = `${n.owner}/${n.guid}`;
    const isPinned = pinned.has(k);
    const active = sel?.owner === n.owner && sel.guid === n.guid;
    return (
      <div key={k} className={`group flex items-start gap-1 pr-2 ${active ? 'bg-surface' : 'hover:bg-surface/50'}`}>
        <button onClick={() => open(n)} className={`min-w-0 flex-1 py-2 text-left ${indent ? 'pl-12' : 'pl-5'}`}>
          <div className="truncate text-[13px] font-semibold text-ink">{n.title || '제목 없음'}</div>
          {n.snippet && <div className="mt-0.5 truncate text-[12px] text-ink-2">{n.snippet}</div>}
          <div className="mt-0.5 truncate text-[11px] text-ink-3">{[n.notebook, n.editedBy, relTime(n.updated)].filter(Boolean).join(' · ')}{n.owner === me ? ' · 내 노트' : ''}</div>
        </button>
        {edit && (
          <button
            onClick={() => void run(() => (isPinned ? api.unpin(id, n.owner, n.guid) : api.pin(id, n.owner, n.guid)))}
            title={isPinned ? '고정 풀기' : '스페이스 맨 위에 고정'}
            aria-label={`${n.title || '제목 없음'} ${isPinned ? '고정 풀기' : '고정'}`}
            className={`mt-2 rounded p-1 text-ink-2 hover:bg-surface ${isPinned ? '' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'}`}
          >
            {isPinned ? <PinOff size={13} /> : <Pin size={13} />}
          </button>
        )}
      </div>
    );
  };

  return (
    <>
      <section className="flex w-[360px] shrink-0 flex-col border-r border-line max-lg:w-[300px]" aria-label={`스페이스 ${data.name}`}>
        <div className="px-5 pb-3 pt-5">
          <div className="flex items-center gap-2">
            <Boxes size={18} className="shrink-0 text-accent" />
            <h1 className="min-w-0 flex-1 truncate text-[20px] font-semibold text-ink">{data.name}</h1>
            <button onClick={() => void load()} title="새로 고침" aria-label="새로 고침" className="rounded-full p-1.5 text-ink-2 hover:bg-surface"><RotateCw size={14} /></button>
            {manage && <button onClick={rename} title="이름 바꾸기" aria-label="스페이스 이름 바꾸기" className="rounded-full p-1.5 text-ink-2 hover:bg-surface"><Pencil size={14} /></button>}
            {data.role === 'owner'
              ? <button onClick={remove} title="스페이스 삭제" aria-label="스페이스 삭제" className="rounded-full p-1.5 text-ink-2 hover:bg-surface hover:text-danger"><Trash2 size={14} /></button>
              : <button onClick={leave} title="나가기" aria-label="스페이스에서 나가기" className="rounded-full p-1.5 text-ink-2 hover:bg-surface"><LogOut size={14} /></button>}
          </div>
          <div className="mt-1 text-[12px] text-ink-3">{data.ownerEmail} 님의 스페이스 · 내 권한 {SPACE_ROLE_LABEL[data.role]}</div>
          {data.description ? (
            <p className="mt-2 whitespace-pre-wrap text-[13px] leading-5 text-ink-2">{data.description}{manage && <button onClick={describe} className="ml-1 text-[12px] text-accent">고치기</button>}</p>
          ) : manage ? (
            <button onClick={describe} className="mt-2 text-[12px] text-accent">+ 설명 쓰기</button>
          ) : null}
        </div>
        <div className="flex-1 overflow-y-auto pb-4">
          {data.pins.length > 0 && (
            <>
              <h2 className="flex items-center gap-1 px-5 pb-1 pt-2 text-[12px] font-semibold text-ink-2"><Pin size={12} /> 고정 노트</h2>
              {data.pins.map((p) => noteRow(p))}
            </>
          )}
          <h2 className="flex items-center px-5 pb-1 pt-4 text-[12px] font-semibold text-ink-2">
            <span className="flex-1">노트북 {data.notebooks.length}</span>
            {edit && <button onClick={() => setAdding(true)} className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] text-accent hover:bg-surface"><Plus size={12} /> 노트북 넣기</button>}
          </h2>
          {data.notebooks.length === 0 && <p className="px-5 py-2 text-[12px] leading-5 text-ink-3">아직 노트북이 없습니다. 노트북을 넣으면 멤버 모두가 각자의 권한으로 봅니다.</p>}
          {data.notebooks.map((b) => {
            const k = `${b.owner}/${b.guid}`;
            const notes = openNbs[k];
            const isOpen = k in openNbs;
            return (
              <div key={k}>
                <div className="group flex items-center gap-1 pr-2 hover:bg-surface/50">
                  <button onClick={() => void toggleNb(b.owner, b.guid)} aria-expanded={isOpen} className="flex min-w-0 flex-1 items-center gap-2 px-5 py-2 text-left">
                    {isOpen ? <ChevronDown size={13} className="shrink-0 text-ink-2" /> : <ChevronRight size={13} className="shrink-0 text-ink-2" />}
                    <BookOpen size={14} className="shrink-0 text-ink-2" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold text-ink">{b.name || '이름 없는 노트북'}</span>
                      <span className="block truncate text-[11px] text-ink-3">{b.mine ? '내 노트북' : b.ownerEmail} · 노트 {b.notes}</span>
                    </span>
                  </button>
                  {edit && !b.mine && <button onClick={() => void newNoteIn(b.owner, b.guid)} title="이 노트북에 새 노트" aria-label={`${b.name}에 새 노트`} className="rounded p-1 text-ink-2 hover:bg-surface"><Plus size={14} /></button>}
                  {(manage || b.mine) && (
                    <button
                      onClick={async () => { if (await confirm({ title: `'${b.name}'을(를) 스페이스에서 빼기`, body: '노트북과 노트는 주인에게 그대로 남습니다. 멤버는 더 이상 볼 수 없습니다.', confirmText: '빼기' })) void run(() => api.removeNotebook(id, b.owner, b.guid), true); }}
                      title="스페이스에서 빼기" aria-label={`${b.name} 스페이스에서 빼기`} className="rounded p-1 text-ink-2 opacity-0 hover:bg-surface group-hover:opacity-100 focus:opacity-100"
                    ><X size={13} /></button>
                  )}
                </div>
                {isOpen && (notes == null
                  ? <div className="flex justify-center py-2 text-ink-2"><Loader2 size={14} className="animate-spin" /></div>
                  : notes.length === 0 ? <p className="py-1 pl-12 text-[12px] text-ink-3">노트가 없습니다</p>
                  : notes.map((n) => noteRow({ owner: b.owner, guid: n.guid, title: n.title, snippet: '', updated: n.updated }, true)))}
              </div>
            );
          })}
          {data.recent.length > 0 && (
            <>
              <h2 className="px-5 pb-1 pt-4 text-[12px] font-semibold text-ink-2">최근 노트</h2>
              {data.recent.slice(0, 12).map((n) => noteRow(n))}
            </>
          )}
          <h2 className="flex items-center px-5 pb-1 pt-4 text-[12px] font-semibold text-ink-2">
            <span className="flex-1">멤버 {data.members.length}</span>
            {manage && <button onClick={() => setInviting(true)} className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] text-accent hover:bg-surface"><UserPlus size={12} /> 초대</button>}
          </h2>
          {data.members.map((m) => (
            <div key={m.email} className="group flex items-center gap-2 px-5 py-1.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface text-[11px] font-semibold uppercase text-ink-2">{m.email[0]}</span>
              <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{m.email}{m.email === myEmail ? ' (나)' : ''}</span>
              {manage && m.role !== 'owner' ? (
                <select
                  value={m.role}
                  aria-label={`${m.email} 권한`}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === 'remove') void run(() => api.removeMember(id, m.email), true);
                    else void run(() => api.setMember(id, m.email, v as PersonPermission));
                  }}
                  className="h-7 rounded border border-line bg-panel px-1 text-[12px] text-ink-2"
                >
                  <option value="read">보기</option>
                  <option value="modify">편집</option>
                  <option value="full">관리</option>
                  <option value="remove">내보내기</option>
                </select>
              ) : (
                <span className="text-[12px] text-ink-3">{SPACE_ROLE_LABEL[m.role]}</span>
              )}
            </div>
          ))}
        </div>
      </section>
      <div className="flex min-w-0 flex-1 bg-editor">
        {sel ? (
          <SharedNote key={`${sel.owner}/${sel.guid}`} api={shareApi} owner={sel.owner} guid={sel.guid} myEmail={myEmail} canLeave={false} onLeft={() => setSel(null)} onSaved={() => void load()} />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-[14px] text-ink-3">
            <Boxes size={32} />
            <p>노트를 고르면 여기에 열립니다.</p>
            <p className="max-w-[360px] text-[12px] leading-5">스페이스는 여러 사람이 같이 쓰는 공간입니다. 노트북을 넣으면 멤버 모두가 각자의 권한(보기·편집·관리)으로 봅니다.</p>
          </div>
        )}
      </div>
      {adding && <AddNotebook have={new Set(data.notebooks.filter((b) => b.mine).map((b) => b.guid))} onClose={() => setAdding(false)}
        onPick={async (guid) => { setAdding(false); await beforeAddNotebook(); void run(() => api.addNotebook(id, me, guid), true); }} />}
      {inviting && <Invite onClose={() => setInviting(false)} onInvite={(email, role) => { setInviting(false); void run(() => api.setMember(id, email, role), true); }} />}
    </>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose(): void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center sn-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }} role="dialog" aria-label={title}>
      <div className="w-[400px] max-w-[92vw] rounded-xl bg-app p-4 shadow-xl">
        <div className="mb-3 text-[15px] font-semibold text-ink">{title}</div>
        {children}
      </div>
    </div>
  );
}

function AddNotebook({ have, onPick, onClose }: { have: Set<string>; onPick(guid: string): void; onClose(): void }) {
  const notebooks = useLiveQuery(() => db.notebooks.toArray(), []);
  const list = useMemo(() => (notebooks ?? []).filter((n) => !have.has(n.guid)).sort((a, b) => a.name.localeCompare(b.name, 'ko')), [notebooks, have]);
  return (
    <Modal title="스페이스에 노트북 넣기" onClose={onClose}>
      <p className="mb-2 text-[12px] leading-5 text-ink-2">넣은 노트북은 스페이스 멤버 모두에게 각자의 권한으로 열립니다. 노트북은 계속 내 계정에 있습니다.</p>
      <div className="max-h-[300px] overflow-y-auto">
        {list.length === 0 && <p className="py-4 text-center text-[13px] text-ink-3">넣을 노트북이 없습니다</p>}
        {list.map((n) => (
          <button key={n.guid} onClick={() => onPick(n.guid)} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-[13px] text-ink hover:bg-surface">
            <BookOpen size={14} className="text-ink-2" /> {n.name}{n.stack ? <span className="text-[11px] text-ink-3"> · {n.stack}</span> : null}
          </button>
        ))}
      </div>
      <div className="mt-3 flex justify-end"><button onClick={onClose} className="h-8 rounded-md px-3 text-[13px] text-ink-2 hover:bg-surface">닫기</button></div>
    </Modal>
  );
}

function Invite({ onInvite, onClose }: { onInvite(email: string, role: PersonPermission): void; onClose(): void }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<PersonPermission>('modify');
  return (
    <Modal title="스페이스에 초대" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (email.trim()) onInvite(email.trim(), role); }} className="flex flex-col gap-3">
        <input autoFocus type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="이메일 주소" aria-label="초대할 이메일"
          className="h-9 rounded-md border border-line bg-panel px-3 text-[14px] text-ink outline-none focus:border-accent" />
        <select value={role} onChange={(e) => setRole(e.target.value as PersonPermission)} aria-label="권한" className="h-9 rounded-md border border-line bg-panel px-2 text-[13px] text-ink">
          <option value="read">보기 — 노트를 볼 수만 있음</option>
          <option value="modify">편집 — 노트 쓰기·고치기, 노트북 넣기, 고정</option>
          <option value="full">관리 — 편집 + 멤버 초대·이름 바꾸기</option>
        </select>
        <p className="text-[12px] leading-5 text-ink-3">상대가 이 주소로 가입하고 이메일을 확인하면 사이드바 '스페이스'에 보입니다.</p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-8 rounded-md px-3 text-[13px] text-ink-2 hover:bg-surface">취소</button>
          <button type="submit" className="h-8 rounded-md bg-primary px-3 text-[13px] font-semibold text-on-primary">초대</button>
        </div>
      </form>
    </Modal>
  );
}
