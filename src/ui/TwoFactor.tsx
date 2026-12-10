/**
 * 2단계 인증 화면: 로그인 때 코드 묻기(TwoFactorPrompt) · 계정 메뉴의 켜기·끄기(TwoFactorDialog).
 * 인증 앱(Google Authenticator, 1Password, iPhone 암호 등)에 QR을 찍거나 키를 넣고, 앱이 보여 주는 6자리 코드를 쓴다.
 */
import { useEffect, useState } from 'react';
import { Copy, Download, Loader2, ShieldCheck, X } from 'lucide-react';
import { authMessage, setTwoFactorAsker, twoFactorApi } from '../db/auth';
import type { Session } from '../db/server';
import { groupSecret, type TwoFactorReauth, type TwoFactorStatus } from '../core/twofa';
import { useDialogs } from './dialogs';
import { saveText } from '../db/enexIO';

const reInput = 'h-10 w-full rounded-lg border border-line bg-app px-3 text-[14px] text-ink outline-none focus:border-accent';

function Modal({ title, onClose, children }: { title: string; onClose(): void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center sn-backdrop p-4" role="dialog" aria-label={title} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-[420px] rounded-2xl bg-app p-6 text-ink shadow-pop">
        <div className="mb-3 flex items-center gap-2">
          <ShieldCheck size={20} className="text-accent" />
          <h2 className="flex-1 text-[17px] font-semibold">{title}</h2>
          <button aria-label="닫기" onClick={onClose} className="rounded-md p-1 text-ink-2 hover:bg-surface"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

const CodeInput = ({ value, onChange, autoFocus = true, label = '인증 코드' }: { value: string; onChange(v: string): void; autoFocus?: boolean; label?: string }) => (
  <input
    value={value}
    onChange={(e) => onChange(e.target.value.slice(0, 12))}
    autoFocus={autoFocus}
    inputMode="text"
    autoComplete="one-time-code"
    aria-label={label}
    placeholder="123456"
    className="h-12 w-full rounded-xl border border-line bg-editor px-4 text-center font-mono text-[22px] tracking-[0.3em] text-ink outline-none focus:border-accent"
  />
);

/** 로그인 2단계: 앱 어디서든 로그인하면 이 창이 뜬다 (App 최상위에 하나) */
export function TwoFactorPrompt() {
  const [req, setReq] = useState<null | { ticket: string; resolve(s: Session | null): void }>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    setTwoFactorAsker((ticket) => new Promise((resolve) => { setCode(''); setErr(''); setReq({ ticket, resolve }); }));
    return () => setTwoFactorAsker(null);
  }, []);
  if (!req) return null;
  const close = (s: Session | null) => { req.resolve(s); setReq(null); };
  const submit = async () => {
    if (!code.trim()) return;
    setBusy(true);
    setErr('');
    try {
      close(await twoFactorApi.verify<Session>(req.ticket, code));
    } catch (e) {
      const m = authMessage(e);
      setErr(m);
      if (/처음부터/.test(m)) setTimeout(() => close(null), 1500);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="2단계 인증" onClose={() => close(null)}>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="flex flex-col gap-3">
        <p className="text-[14px] text-ink-2">인증 앱에 보이는 6자리 코드를 넣으세요. 휴대폰을 잃어버렸으면 복구 코드(xxxx-xxxx)를 넣어도 됩니다.</p>
        <CodeInput value={code} onChange={setCode} />
        {err && <p className="text-[13px] text-danger" role="alert">{err}</p>}
        <button type="submit" disabled={busy || !code.trim()} className="flex h-11 items-center justify-center gap-2 rounded-full bg-primary text-[15px] font-semibold text-on-primary disabled:opacity-50">
          {busy && <Loader2 size={16} className="animate-spin" />} 확인
        </button>
      </form>
    </Modal>
  );
}

/** 계정 메뉴 → 2단계 인증: 상태 · 켜기(QR → 코드 확인 → 복구 코드) · 끄기 */
export function TwoFactorDialog({ email, onClose }: { email: string; onClose(): void }) {
  const { toast } = useDialogs();
  const [status, setStatus] = useState<TwoFactorStatus | null>(null);
  const [setup, setSetup] = useState<null | { secret: string; uri: string; qr: string }>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState('');
  const [re, setRe] = useState<TwoFactorReauth>({});
  const [sent, setSent] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { twoFactorApi.status().then(setStatus, (e) => setErr(authMessage(e))); }, []);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr('');
    try { await fn(); } catch (e) { setErr(authMessage(e)); } finally { setBusy(false); }
  };
  const start = () => run(async () => {
    const s = await twoFactorApi.setup(re);
    setRe({});
    const QRCode = (await import('qrcode')).default; // QR 만들기(21KB)는 2단계 인증을 켤 때만 받는다
    const qr = await QRCode.toDataURL(s.uri, { margin: 1, width: 220, errorCorrectionLevel: 'M' });
    setSetup({ ...s, qr });
    setCode('');
  });
  const enable = () => run(async () => {
    const r = await twoFactorApi.enable(code);
    setCodes(r.recoveryCodes);
    setSetup(null);
    setStatus({ enabled: true, recoveryLeft: r.recoveryCodes.length });
    setCode('');
  });
  const disable = () => run(async () => {
    await twoFactorApi.disable(code);
    setStatus({ enabled: false, recoveryLeft: 0 });
    setCode('');
    toast('2단계 인증을 껐습니다.');
  });

  return (
    <Modal title="2단계 인증" onClose={onClose}>
      {!status && !err && <Loader2 size={18} className="animate-spin text-ink-3" />}
      {codes ? (
        <div className="flex flex-col gap-3">
          <p className="text-[14px] text-ink-2">켰습니다. 휴대폰을 잃어버렸을 때 쓸 <b className="text-ink">복구 코드</b>입니다. 각각 한 번만 쓸 수 있고, 지금만 보여 드립니다. 안전한 곳에 보관하세요.</p>
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-surface p-3 font-mono text-[15px]" aria-label="복구 코드">
            {codes.map((c) => <span key={c}>{c}</span>)}
          </div>
          <div className="flex gap-2">
            <button onClick={() => navigator.clipboard.writeText(codes.join('\n')).then(() => toast('복사했습니다'))} className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full border border-line text-[13px] hover:bg-surface"><Copy size={14} /> 복사</button>
            <button onClick={() => saveText('note-복구코드.txt', `note 2단계 인증 복구 코드 (${email})\n\n${codes.join('\n')}\n`, 'text/plain;charset=utf-8')} className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full border border-line text-[13px] hover:bg-surface"><Download size={14} /> 파일로 저장</button>
          </div>
          <button onClick={onClose} className="h-10 rounded-full bg-primary text-[14px] font-semibold text-on-primary">다 했습니다</button>
        </div>
      ) : setup ? (
        <form onSubmit={(e) => { e.preventDefault(); void enable(); }} className="flex flex-col gap-3">
          <p className="text-[14px] text-ink-2">① 휴대폰 인증 앱(Google Authenticator, Microsoft Authenticator, 1Password, iPhone 암호 앱 등)에서 이 QR을 찍으세요.</p>
          <img src={setup.qr} alt="인증 앱에 넣을 QR 코드" width={220} height={220} className="mx-auto rounded-lg bg-white p-1" />
          <details className="text-[13px] text-ink-2">
            <summary className="cursor-pointer">QR을 찍을 수 없으면 키 직접 넣기</summary>
            <code className="mt-1 block select-all break-all rounded-lg bg-surface p-2 font-mono text-[13px] text-ink">{groupSecret(setup.secret)}</code>
            <span className="text-[12px] text-ink-3">계정: {email} · 시간 기준 · 6자리</span>
          </details>
          <p className="text-[14px] text-ink-2">② 앱에 뜬 6자리 코드를 넣으세요.</p>
          <CodeInput value={code} onChange={setCode} />
          {err && <p className="text-[13px] text-danger" role="alert">{err}</p>}
          <button type="submit" disabled={busy || !code.trim()} className="flex h-11 items-center justify-center gap-2 rounded-full bg-primary text-[15px] font-semibold text-on-primary disabled:opacity-50">{busy && <Loader2 size={16} className="animate-spin" />} 켜기</button>
        </form>
      ) : status?.enabled ? (
        <form onSubmit={(e) => { e.preventDefault(); void disable(); }} className="flex flex-col gap-3">
          <p className="text-[14px] text-ink-2"><b className="text-ink">켜져 있습니다.</b> 새 기기에서 로그인할 때 비밀번호(또는 Google) 다음에 인증 앱 코드를 묻습니다. 남은 복구 코드 {status.recoveryLeft}개.</p>
          <p className="text-[13px] text-ink-3">끄려면 지금 코드나 복구 코드를 넣으세요.</p>
          <CodeInput value={code} onChange={setCode} autoFocus={false} />
          {err && <p className="text-[13px] text-danger" role="alert">{err}</p>}
          <button type="submit" disabled={busy || !code.trim()} className="h-10 rounded-full border border-danger text-[14px] font-semibold text-danger disabled:opacity-50">2단계 인증 끄기</button>
        </form>
      ) : status ? (
        <div className="flex flex-col gap-3">
          <p className="text-[14px] text-ink-2">비밀번호가 새어도 내 휴대폰의 인증 앱 코드 없이는 로그인할 수 없게 합니다. 이미 로그인한 기기는 그대로입니다.</p>
          {status.hasPassword === false ? (
            <div className="flex gap-2">
              <input inputMode="numeric" autoComplete="one-time-code" aria-label="메일로 받은 확인 코드" placeholder="메일로 받은 6자리 코드" className={reInput} value={re.emailCode ?? ''} onChange={(e) => setRe({ emailCode: e.target.value })} />
              <button type="button" className="shrink-0 rounded-full border border-line px-3 text-[13px] hover:bg-surface" onClick={() => twoFactorApi.emailCode().then(() => setSent('계정 메일로 코드를 보냈습니다.'), (e) => setSent(authMessage(e)))}>코드 받기</button>
            </div>
          ) : (
            <input type="password" autoComplete="current-password" aria-label="계정 비밀번호" placeholder="계정 비밀번호" className={reInput} value={re.password ?? ''} onChange={(e) => setRe({ password: e.target.value })} />
          )}
          <p className="text-[12px] text-ink-3">본인 확인: 로그인이 남아 있는 다른 기기에서 남이 켜지 못하게 {status.hasPassword === false ? '메일 코드' : '비밀번호'}를 다시 묻습니다.</p>
          {sent && <p className="text-[12px] text-ink-3">{sent}</p>}
          {err && <p className="text-[13px] text-danger" role="alert">{err}</p>}
          <button onClick={() => void start()} disabled={busy || !(re.password || re.emailCode?.trim())} className="flex h-11 items-center justify-center gap-2 rounded-full bg-primary text-[15px] font-semibold text-on-primary disabled:opacity-50">{busy && <Loader2 size={16} className="animate-spin" />} 켜기 시작</button>
        </div>
      ) : err ? <p className="text-[13px] text-danger">{err}</p> : null}
    </Modal>
  );
}
