/**
 * 노트 공유 창 (구현 명세 ③ §6): 사람 초대(보기 / 편집 / 편집·초대)와 일반 액세스(초대한 사람만 / 링크 보기 / 링크 편집).
 * 권한만 바꾸면 링크는 그대로이고, '초대한 사람만'으로 끄면 그 링크는 더 열리지 않는다.
 */
import { useEffect, useState } from 'react';
import { Check, Copy, Globe, Loader2, Lock, UserPlus, X } from 'lucide-react';
import { LINK_LABEL, PERSON_LABEL, shareUrl, type LinkPermission, type PersonPermission, type ShareApi, type ShareInfo } from '../core/sharing';
import { useDialogs } from './dialogs';
import { shareOrigin } from '../db/server';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function ShareDialog({ api, owner, guid, title, onClose, kind = 'note' }: { api: ShareApi; owner: string; guid: string; title: string; onClose(): void; kind?: 'note' | 'notebook' }) {
  const nb = kind === 'notebook';
  const ops = nb
    ? { info: api.notebookInfo.bind(api), invite: api.notebookInvite.bind(api), remove: api.notebookRemove.bind(api) }
    : { info: api.info.bind(api), invite: api.invite.bind(api), remove: api.remove.bind(api) };
  const { toast } = useDialogs();
  const [info, setInfo] = useState<ShareInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [perm, setPerm] = useState<PersonPermission>('modify');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = () => ops.info(owner, guid).then(setInfo, (e) => setError(errText(e)));
  useEffect(() => { void load(); }, [owner, guid]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const invite = () => {
    const v = email.trim();
    if (!v) return;
    void run(async () => {
      await ops.invite(owner, guid, v, perm);
      setEmail('');
      toast(`${v} 님과 공유했습니다. 그 주소로 로그인하면 '나와 공유됨'에 보입니다.`);
    });
  };

  const copy = async (token: string) => {
    await navigator.clipboard?.writeText(shareUrl(token, shareOrigin())).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const linkPerm: LinkPermission | 'none' = info?.link?.permission ?? 'none';

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/20 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label={nb ? '노트북 공유' : '노트 공유'}
        className="w-[480px] max-w-[calc(100vw-32px)] rounded-2xl border border-line bg-app p-6 shadow-modal"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <div className="mb-4 flex items-start gap-3">
          <h2 className="min-w-0 flex-1 truncate text-[20px] font-semibold text-ink">'{title || '제목 없음'}' {nb ? '노트북 ' : ''}공유</h2>
          <button onClick={onClose} aria-label="닫기" className="rounded-full p-1 text-ink-2 hover:bg-surface"><X size={18} /></button>
        </div>

        {error ? (
          <p className="text-[14px] text-danger">{error}</p>
        ) : !info ? (
          <div className="flex justify-center py-8 text-ink-2"><Loader2 size={20} className="animate-spin" /></div>
        ) : (
          <>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); invite(); }}>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="이메일 주소"
                aria-label="초대할 이메일"
                autoFocus
                className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-panel px-3 text-[14px] text-ink outline-none focus:border-accent"
              />
              <PermSelect value={perm} onChange={setPerm} label="초대 권한" />
              <button disabled={busy || !email.trim()} className="flex h-10 items-center gap-1.5 rounded-full bg-primary px-4 text-[14px] font-semibold text-on-primary disabled:opacity-50">
                <UserPlus size={15} /> 초대
              </button>
            </form>

            <h3 className="mb-1 mt-5 text-[12px] font-semibold text-ink-2">접근할 수 있는 사람</h3>
            <ul className="max-h-[220px] overflow-y-auto">
              <li className="flex h-10 items-center gap-3 text-[14px]">
                <Avatar email={info.ownerEmail} />
                <span className="min-w-0 flex-1 truncate text-ink">{info.ownerEmail}</span>
                <span className="text-[13px] text-ink-3">소유자</span>
              </li>
              {info.people.map((p) => (
                <li key={p.email} className="flex h-10 items-center gap-3 text-[14px]">
                  <Avatar email={p.email} />
                  <span className="min-w-0 flex-1 truncate text-ink">{p.email}</span>
                  <PermSelect value={p.permission} onChange={(v) => run(() => ops.invite(owner, guid, p.email, v))} label={`${p.email} 권한`} />
                  <button onClick={() => run(() => ops.remove(owner, guid, p.email))} aria-label={`${p.email} 공유 끊기`} title="공유 끊기" className="rounded-full p-1 text-ink-2 hover:bg-surface hover:text-danger">
                    <X size={15} />
                  </button>
                </li>
              ))}
            </ul>

            {nb ? (
              <p className="mt-4 text-[12px] leading-relaxed text-ink-3">
                초대한 사람은 이 노트북의 모든 노트(앞으로 넣는 노트 포함)를 같은 권한으로 엽니다. 편집 권한이 있으면 새 노트도 만들 수 있습니다. 링크 공유는 노트마다 따로 켭니다.
              </p>
            ) : (<>
            <h3 className="mb-2 mt-5 text-[12px] font-semibold text-ink-2">일반 액세스</h3>
            <div className="flex items-center gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface text-ink-2">{linkPerm === 'none' ? <Lock size={15} /> : <Globe size={15} />}</span>
              <div className="min-w-0 flex-1">
                <select
                  value={linkPerm}
                  disabled={busy}
                  aria-label="일반 액세스"
                  onChange={(e) => run(() => api.setLink(owner, guid, e.target.value as LinkPermission | 'none'))}
                  className="h-8 rounded-md bg-transparent text-[14px] font-medium text-ink outline-none hover:bg-surface"
                >
                  {(['none', 'view', 'edit'] as const).map((k) => <option key={k} value={k}>{LINK_LABEL[k]}</option>)}
                </select>
                <p className="text-[12px] text-ink-3">
                  {linkPerm === 'none' ? '초대한 사람만 로그인해서 열 수 있습니다.' : linkPerm === 'view' ? '링크가 있으면 로그인하지 않아도 볼 수 있습니다.' : '링크가 있으면 로그인하지 않아도 고칠 수 있습니다.'}
                </p>
              </div>
            </div>
            {info.link && (
              <div className="mt-3 flex gap-2">
                <input readOnly value={shareUrl(info.link.token, shareOrigin())} aria-label="공유 링크" onFocus={(e) => e.target.select()} className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-panel px-3 text-[12px] text-ink-2 outline-none" />
                <button onClick={() => copy(info.link!.token)} className="flex h-9 items-center gap-1.5 rounded-full border border-line px-3.5 text-[13px] font-medium text-ink hover:bg-surface">
                  {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? '복사됨' : '링크 복사'}
                </button>
              </div>
            )}
            </>)}
            {info.role === 'full' && <p className="mt-4 text-[12px] text-ink-3">편집·초대 권한으로 공유 설정을 바꾸고 있습니다.</p>}
          </>
        )}
      </div>
    </div>
  );
}

function PermSelect({ value, onChange, label }: { value: PersonPermission; onChange(v: PersonPermission): void; label: string }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as PersonPermission)} aria-label={label} className="h-10 rounded-lg bg-transparent px-1 text-[13px] text-ink-2 outline-none hover:bg-surface">
      {(['read', 'modify', 'full'] as const).map((k) => <option key={k} value={k}>{PERSON_LABEL[k]}</option>)}
    </select>
  );
}

export function Avatar({ email }: { email: string }) {
  return <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-[13px] font-semibold text-on-primary">{email.slice(0, 1).toUpperCase()}</span>;
}
