/**
 * 구글·아웃룩 캘린더 양방향 연결 (다른 캘린더 창의 첫 칸).
 * 연결 단추 → 브라우저에서 제공자 로그인·허용 → 서버 확인 화면에서 '연결하기'. 이 창은 돌아올 때까지 목록을 다시 읽는다.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, RefreshCw, Unplug } from 'lucide-react';
import { ProviderLogo } from './ProviderLogo';
import { PROVIDER_LABEL, syncedAgo, type CalProvider, type CalSyncState } from '../../core/calsync';
import { localTimeZone } from '../../core/ical';
import { calSyncApi } from '../../db/server';
import { isDesktop } from '../../desktop/platform';
import { useDialogs } from '../dialogs';

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function openOutside(url: string) {
  if (isDesktop) {
    const { openExternal } = await import('../../desktop/bridge');
    await openExternal(url);
  } else {
    // 'noopener'를 주면 열렸어도 null이 돌아와 구분할 수 없어, 연 뒤 opener를 끊는다
    const w = window.open(url, '_blank');
    if (w) w.opener = null;
    else window.location.href = url; // 팝업이 막히면 이 창에서 (돌아오면 목록을 다시 읽는다)
  }
}

export function CalendarSync({ btn }: { btn: string }) {
  const { confirm, toast } = useDialogs();
  const [state, setState] = useState<CalSyncState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const count = useRef(0);

  const load = useCallback(async () => {
    try {
      const s = await calSyncApi.list();
      setState(s);
      setError(null);
      if (s.accounts.length !== count.current) {
        if (s.accounts.length > count.current && count.current >= 0) setWaiting(false);
        count.current = s.accounts.length;
      }
    } catch (e) {
      setError(msg(e));
    }
  }, []);

  useEffect(() => {
    void load();
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  // 브라우저에서 연결을 끝낼 때까지 가끔 다시 읽는다 (5분까지)
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void load(), 3000);
    const stop = setTimeout(() => setWaiting(false), 5 * 60_000);
    return () => { clearInterval(t); clearTimeout(stop); };
  }, [waiting, load]);

  const connect = async (p: CalProvider) => {
    setBusy(p);
    try {
      await openOutside(await calSyncApi.start(p, localTimeZone()));
      setWaiting(true);
    } catch (e) {
      toast(msg(e));
    } finally {
      setBusy(null);
    }
  };

  const enabled = state ? (Object.keys(state.providers) as CalProvider[]).filter((p) => state.providers[p]) : [];
  return (
    <section aria-label="구글·아웃룩 캘린더와 같이 쓰기">
      <h3 className="text-[15px] font-semibold text-ink">구글·아웃룩 캘린더와 같이 쓰기</h3>
      <p className="mt-1 text-[13px] leading-5 text-ink-2">
        계정을 연결하면 그 캘린더의 일정이 이 앱에 들어오고, 여기서 고치거나 지운 일정도 그쪽에 반영됩니다. 서버가 몇 분마다 맞추고, 양쪽에서 같이 고쳤으면 나중에 고친 쪽이 남습니다.
      </p>
      {!state ? (
        <div className="mt-3 text-[13px] text-ink-3">{error ?? <Loader2 size={16} className="animate-spin" />}</div>
      ) : (
        <>
          {state.accounts.length > 0 && (
            <ul className="mt-3 space-y-2">
              {state.accounts.map((a) => (
                <li key={a.id} className="rounded-xl border border-line px-3 py-2.5" aria-label={`${a.label} ${a.email}`}>
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 truncate text-[14px] font-medium text-ink">{a.provider && <ProviderLogo provider={a.provider} />}{a.label} · {a.email || '계정'}</div>
                      <div className={`text-[12px] ${a.lastError ? 'text-danger' : 'text-ink-3'}`}>{a.lastError ?? syncedAgo(a.lastSync)}</div>
                    </div>
                    <button
                      disabled={!!busy}
                      aria-label="지금 맞추기"
                      title="지금 맞추기"
                      onClick={async () => {
                        setBusy(a.id);
                        try {
                          const r = await calSyncApi.sync(a.id);
                          toast(r.pulled + r.pushed + r.deleted ? `가져옴 ${r.pulled} · 보냄 ${r.pushed} · 지움 ${r.deleted}` : '이미 같습니다.');
                        } catch (e) {
                          toast(msg(e));
                        } finally {
                          setBusy(null);
                          void load();
                        }
                      }}
                      className="rounded-full p-1.5 text-ink-2 hover:bg-surface disabled:opacity-40"
                    >{busy === a.id ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}</button>
                    <button
                      disabled={!!busy}
                      aria-label="연결 끊기"
                      title="연결 끊기"
                      onClick={async () => {
                        const ok = await confirm({ title: `${a.label} 연결을 끊을까요?`, body: '더 이상 양쪽 일정이 맞춰지지 않습니다. 이미 가져온 일정은 이 앱에 남습니다.', confirmText: '끊기', danger: true });
                        if (!ok) return;
                        try { await calSyncApi.disconnect(a.id, true); } catch (e) { toast(msg(e)); }
                        void load();
                      }}
                      className="rounded-full p-1.5 text-ink-2 hover:bg-surface disabled:opacity-40"
                    ><Unplug size={16} /></button>
                  </div>
                  <label className="mt-1.5 flex items-center gap-2 text-[13px] text-ink">
                    <input
                      type="checkbox"
                      checked={a.pushNew}
                      onChange={async (x) => { const on = x.target.checked; try { await calSyncApi.setPushNew(a.id, on); } catch (e) { toast(msg(e)); } void load(); }}
                    />
                    이 앱에서 만든 새 일정도 여기에 넣기{state.accounts.length > 1 ? ' (한 캘린더만)' : ''}
                  </label>
                </li>
              ))}
            </ul>
          )}
          {enabled.length ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {enabled.map((p) => (
                <button key={p} disabled={!!busy} onClick={() => void connect(p)} className={btn}>
                  {busy === p ? <Loader2 size={14} className="animate-spin" /> : <ProviderLogo provider={p} />}
                  {PROVIDER_LABEL[p]} 연결
                </button>
              ))}
              {waiting && <span role="status" className="text-[12px] text-ink-3">브라우저에서 허용하고 '연결하기'를 누르면 여기에 나타납니다…</span>}
            </div>
          ) : (
            <p className="mt-3 rounded-lg bg-surface px-3 py-2 text-[12px] leading-5 text-ink-2">
              서버에 구글(GOOGLE_CLIENT_ID)이나 아웃룩(MS_CLIENT_ID) 연결 키가 아직 없습니다. 서버 설정 안내(docs/raspberry-pi.md)의 '캘린더 연결'을 따라 넣으면 여기서 연결할 수 있습니다. 그 전에는 아래의 구독 주소와 .ics 가져오기를 쓰세요.
            </p>
          )}
        </>
      )}
      {error && state && <p className="mt-2 text-[13px] text-danger">{error}</p>}
    </section>
  );
}
