/**
 * 환경설정 → AI 기능 → 내 AI 키·한도·사용량.
 * 각 계정이 자기 AI 키(Claude·OpenAI·Gemini·직접 주소)를 넣으면 그 계정의 AI 기능은 모두 그 키로, 그 사람 요금으로 돈다.
 * 키는 서버에 암호화해 두고 화면으로는 앞뒤 몇 글자만 온다. 넣기·바꾸기·지우기와 한도 올리기는 비밀번호(+2단계 코드)를 다시 묻는다.
 */
import { useEffect, useState } from 'react';
import { AlertTriangle, ExternalLink, Gift, KeyRound, PauseCircle, PlayCircle, Trash2 } from 'lucide-react';
import { AI_FREE, FREE_NOTICE, type AiAccount, type AiPrefs, type AiProviderKind, type Reauth } from '../../core/ai';
import { aiApi, getSession } from '../../db/server';
import { useAi } from './AiContext';

const ORDER: AiProviderKind[] = ['anthropic', 'openai', 'gemini', 'custom'];
const FEATURE: Record<string, string> = {
  edit: 'AI 편집', search: 'AI로 찾기', ocr: '글자 인식', 'auto-ocr': '자동 글자 인식', transcribe: '받아쓰기',
  organize: '정리 비서', assistant: 'AI 비서', embed: '의미 검색',
};
const when = (t: number) => new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const num = (n: number) => n.toLocaleString('ko-KR');
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const input = 'h-8 w-full rounded-md border border-line bg-app px-2 text-[13px] text-ink outline-none focus:border-accent';

/** 비밀번호(또는 메일 코드)와 2단계 코드 입력 */
function ReauthFields({ acc, value, onChange }: { acc: AiAccount; value: Reauth; onChange(v: Reauth): void }) {
  const [sent, setSent] = useState<string | null>(null);
  return (
    <div className="mt-2 grid gap-2 rounded-lg bg-panel p-3">
      <div className="text-[12px] text-ink-3">본인 확인: 키·한도는 돈과 관련돼 있어 다시 확인합니다. 바꾸면 계정 메일로 알림이 갑니다.</div>
      {acc.needs.password ? (
        <input type="password" autoComplete="current-password" aria-label="계정 비밀번호" placeholder="계정 비밀번호" className={input} value={value.password ?? ''} onChange={(e) => onChange({ ...value, password: e.target.value })} />
      ) : (
        <div className="flex gap-2">
          <input inputMode="numeric" autoComplete="one-time-code" aria-label="메일로 받은 확인 코드" placeholder="메일로 받은 6자리 코드" className={input} value={value.emailCode ?? ''} onChange={(e) => onChange({ ...value, emailCode: e.target.value })} />
          <button type="button" className="shrink-0 rounded-md border border-line px-2 text-[12px] hover:bg-surface" onClick={() => aiApi.emailCode().then(() => setSent('메일을 보냈습니다.'), (e) => setSent(msg(e)))}>코드 받기</button>
        </div>
      )}
      {sent && <div className="text-[12px] text-ink-3">{sent}</div>}
      {acc.needs.twoFactor && (
        <input inputMode="numeric" autoComplete="one-time-code" aria-label="2단계 인증 코드" placeholder="2단계 인증 코드(인증 앱 6자리 또는 복구 코드)" className={input} value={value.code ?? ''} onChange={(e) => onChange({ ...value, code: e.target.value })} />
      )}
    </div>
  );
}

function raisesSpend(old: AiPrefs, n: AiPrefs): boolean {
  if (old.paused && !n.paused) return true;
  if (n.autoOcr && !old.autoOcr) return true;
  return (['dailyRequests', 'monthlyRequests', 'monthlyTokens'] as const).some((k) => (old[k] && !n[k]) || (old[k] && n[k] > old[k]));
}

/** Gemini 무료(기본 키)를 고를 때의 경고·안내 창. 동의해야 고를 수 있다. */
function FreeNoticeDialog({ acc, onDone, onCancel }: { acc: AiAccount; onDone(): void; onCancel(): void }) {
  const [agree, setAgree] = useState(false);
  const [re, setRe] = useState<Reauth>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 내 키를 지우고 바꾸는 경우만 본인 확인
  const replacing = !!acc.key && acc.key.provider !== AI_FREE;
  const free = acc.free!;
  useEffect(() => {
    // 환경설정 창보다 먼저 Esc를 받아 이 창만 닫는다
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } };
    window.addEventListener('keydown', onEsc, true);
    return () => window.removeEventListener('keydown', onEsc, true);
  }, [onCancel]);
  const submit = () => {
    setBusy(true);
    setErr(null);
    aiApi.useFree({ agree: true, ...(replacing ? re : {}) }).then(onDone, (e) => { setErr(msg(e)); setBusy(false); });
  };
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div role="dialog" aria-modal="true" aria-label="Gemini 무료 기본 키 안내" className="max-h-[90vh] w-full max-w-[520px] overflow-y-auto rounded-xl bg-app p-5 text-[13px] shadow-pop">
        <h3 className="mb-1 flex items-center gap-2 text-[16px] font-semibold text-ink"><AlertTriangle size={18} className="text-amber-500" /> Gemini 무료 (기본 키) 쓰기 전에</h3>
        <p className="mb-3 text-ink-3">모델 {free.model} · 계정마다 하루 {num(free.dailyLimit)}번까지</p>
        <ul className="mb-3 grid gap-2">
          {FREE_NOTICE.map((t, i) => (
            <li key={i} className={`rounded-lg p-2.5 leading-5 ${i === 2 ? 'bg-danger/10 text-ink' : 'bg-panel text-ink-2'}`}>{t}</li>
          ))}
        </ul>
        <label className="mb-2 flex cursor-pointer items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={agree} onChange={(e) => setAgree(e.target.checked)} aria-label="안내를 읽었고 동의합니다" />
          <span>위 안내를 읽었고, 민감한 노트에는 쓰지 않겠습니다.</span>
        </label>
        {replacing && (
          <>
            <p className="text-[12px] text-danger">지금 저장된 내 {acc.providers[acc.key!.provider as AiProviderKind]?.label ?? ''} 키는 지워집니다.</p>
            <ReauthFields acc={acc} value={re} onChange={setRe} />
          </>
        )}
        {err && <p role="alert" className="mt-2 text-danger">{err}</p>}
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-[12px] hover:bg-surface">취소</button>
          <button type="button" disabled={!agree || busy} onClick={submit} className="rounded-md bg-ink px-3 py-1.5 text-[12px] text-app disabled:opacity-40">{busy ? '고르는 중…' : '동의하고 쓰기'}</button>
        </div>
      </div>
    </div>
  );
}

/** Gemini 무료(기본 키)를 쓰는 중 */
function FreeCard({ acc, onEdit, onChanged }: { acc: AiAccount; onEdit(): void; onChanged(): void }) {
  const free = acc.free;
  const [notice, setNotice] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="mb-3 rounded-lg border border-line p-3" aria-label="Gemini 무료 기본 키 사용 중">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 font-semibold"><Gift size={14} className="text-accent" /> Gemini 무료 (기본 키)</div>
          <div className="text-[12px] text-ink-3">
            서버 운영자의 무료 키를 같이 씁니다 · 모델 {acc.key!.model} · 오늘 {num(free?.usedToday ?? 0)} / {num(free?.dailyLimit ?? 0)}번 · {when(acc.key!.savedAt)} 동의
          </div>
        </div>
        <button onClick={onEdit} className="rounded-md border border-line px-2 py-1 text-[12px] hover:bg-surface">내 키로 바꾸기</button>
        <button onClick={() => aiApi.deleteKey({}).then(onChanged, (e) => setErr(msg(e)))} className="rounded-md border border-line px-2 py-1 text-[12px] hover:bg-surface hover:text-danger">그만 쓰기</button>
      </div>
      {!free?.available && <p role="alert" className="mt-2 text-danger">서버에서 무료 키가 빠져 지금은 AI가 꺼져 있습니다. 내 키를 넣거나 서버 관리자에게 알려 주세요.</p>}
      <p className="mt-2 text-[12px] leading-5 text-ink-3">
        보낸 글이 Google 제품 개선에 쓰일 수 있으니 민감한 노트에는 쓰지 마세요. <button className="text-accent hover:underline" onClick={() => setNotice((v) => !v)}>안내 {notice ? '접기' : '다시 보기'}</button>
      </p>
      {notice && <ul className="mt-1 grid list-disc gap-1 pl-5 text-[12px] text-ink-3">{FREE_NOTICE.map((t, i) => <li key={i}>{t}</li>)}</ul>}
      {err && <p role="alert" className="mt-1 text-danger">{err}</p>}
    </div>
  );
}

export function AiKeySection({ allOff, onTurnAllOn }: { allOff?: boolean; onTurnAllOn?(): void } = {}) {
  const { refresh } = useAi();
  const [acc, setAcc] = useState<AiAccount | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const signedIn = !!getSession();

  const load = () => aiApi.account().then((a) => { setAcc(a); setError(null); }, (e) => setError(msg(e)));
  useEffect(() => { if (signedIn) void load(); }, [signedIn]);

  if (!signedIn) return <p className="mb-3 rounded-lg bg-panel p-3 text-[13px] text-ink-3">AI 기능은 서버에 로그인한 뒤, 내 AI 키를 넣으면 쓸 수 있습니다.</p>;
  if (!acc) return <p className="mb-3 text-[13px] text-ink-3">{error ?? '불러오는 중…'}</p>;
  if (!acc.userKeys) return <p className="mb-3 rounded-lg bg-panel p-3 text-[13px] text-ink-3">이 서버는 계정별 AI 키를 받지 않도록 설정돼 있습니다. {acc.serverAi ? '서버의 AI를 씁니다.' : 'AI는 꺼져 있습니다.'}</p>;

  const done = () => { setEditing(false); void load(); refresh(); };
  const isFree = acc.key?.provider === AI_FREE;

  return (
    <section className="mb-4 text-[13px]" aria-label="내 AI 키">
      <h3 className="mb-1 flex items-center gap-1.5 font-semibold text-ink-2"><KeyRound size={14} /> 내 AI 키</h3>
      <p className="mb-2 leading-5 text-ink-3">
        AI 기능(다듬기·찾기·글자 인식·받아쓰기·비서)은 <b className="text-ink-2">이 계정에 넣은 키로, 그 키 주인의 요금으로</b> 동작합니다.
        다른 사람(공유 노트 편집자·스페이스 멤버 포함)은 이 키를 쓸 수 없습니다. 키는 서버에 암호화해 두고 다시 보여 주지 않습니다.
        {!acc.key && (acc.serverAi ? ' 키를 넣기 전까지는 서버의 AI를 하루 정해진 횟수만큼 빌려 씁니다.' : ' 키를 넣기 전까지 AI는 꺼져 있습니다.')}
        {acc.free?.available && ' 키가 없으면 서버 운영자의 Gemini 무료(기본 키)를 안내에 동의하고 같이 쓸 수도 있습니다.'}
      </p>
      {error && <p role="alert" className="mb-2 text-danger">{error}</p>}
      {acc.key && allOff && onTurnAllOn && (
        <div className="mb-2 flex items-center gap-2 rounded-lg bg-accent/10 p-2.5 text-[12px] text-ink-2" role="status">
          <span className="flex-1">아래 'AI 기능'이 모두 꺼져 있어 아직 AI 단추가 보이지 않습니다.</span>
          <button onClick={onTurnAllOn} className="shrink-0 rounded-md bg-ink px-2 py-1 text-app">모든 기능 켜기</button>
        </div>
      )}

      {acc.key && !editing && (isFree ? <FreeCard acc={acc} onEdit={() => setEditing(true)} onChanged={done} /> : <KeyCard acc={acc} onEdit={() => setEditing(true)} onDeleted={done} />)}
      {(!acc.key || editing) && <KeyForm acc={acc} onSaved={done} onCancel={acc.key ? () => setEditing(false) : undefined} />}

      {acc.key && !isFree && <LimitsForm acc={acc} onSaved={done} />}
      {acc.key && !isFree && <Usage acc={acc} />}
    </section>
  );
}

function KeyCard({ acc, onEdit, onDeleted }: { acc: AiAccount; onEdit(): void; onDeleted(): void }) {
  const k = acc.key!;
  const [del, setDel] = useState(false);
  const [re, setRe] = useState<Reauth>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="mb-3 rounded-lg border border-line p-3">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{acc.providers[k.provider as AiProviderKind]?.label ?? k.provider}</div>
          <div className="text-[12px] text-ink-3">
            키 <code className="font-mono" aria-label="저장된 키 앞뒤">{k.hint || '(키 없음)'}</code> · 모델 {k.model}
            {k.baseUrl && <> · {k.baseUrl}</>} · {when(k.savedAt)} 저장
          </div>
          {(k.sttModel || k.embedModel) && <div className="text-[12px] text-ink-3">{k.sttModel && `받아쓰기 ${k.sttModel}`}{k.sttModel && k.embedModel && ' · '}{k.embedModel && `의미 검색 ${k.embedModel}`}</div>}
        </div>
        <button onClick={onEdit} className="rounded-md border border-line px-2 py-1 text-[12px] hover:bg-surface">바꾸기</button>
        <button onClick={() => setDel((v) => !v)} aria-label="키 지우기" className="rounded-md p-1 text-ink-2 hover:bg-surface hover:text-danger"><Trash2 size={15} /></button>
      </div>
      {k.broken && <p role="alert" className="mt-2 text-danger">서버의 암호화 비밀 값이 바뀌어 이 키를 풀 수 없습니다. '바꾸기'로 키를 다시 넣어 주세요.</p>}
      {del && (
        <div className="mt-2">
          <ReauthFields acc={acc} value={re} onChange={setRe} />
          {err && <p role="alert" className="mt-1 text-danger">{err}</p>}
          <button disabled={busy} onClick={() => { setBusy(true); aiApi.deleteKey(re).then(onDeleted, (e) => { setErr(msg(e)); setBusy(false); }); }} className="mt-2 rounded-md bg-danger px-3 py-1.5 text-[12px] text-white disabled:opacity-50">키 지우기</button>
        </div>
      )}
    </div>
  );
}

function KeyForm({ acc, onSaved, onCancel }: { acc: AiAccount; onSaved(): void; onCancel?(): void }) {
  // Gemini 무료를 쓰는 중이면 '내 키'는 아직 없는 것으로
  const cur = acc.key && acc.key.provider !== AI_FREE ? { ...acc.key, provider: acc.key.provider as AiProviderKind } : null;
  const [freeOpen, setFreeOpen] = useState(false);
  const free = acc.free;
  const freeNow = acc.key?.provider === AI_FREE;
  const [provider, setProvider] = useState<AiProviderKind>(cur?.provider ?? 'anthropic');
  const [key, setKey] = useState('');
  const [model, setModel] = useState(cur?.model ?? '');
  const [baseUrl, setBaseUrl] = useState(cur?.baseUrl ?? '');
  const [sttModel, setStt] = useState(cur?.sttModel ?? acc.providers[cur?.provider ?? 'anthropic'].stt);
  const [embedModel, setEmbed] = useState(cur?.embedModel ?? acc.providers[cur?.provider ?? 'anthropic'].embed);
  const [re, setRe] = useState<Reauth>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const spec = acc.providers[provider];
  const sameProvider = cur && cur.provider === provider;

  const pick = (p: AiProviderKind) => {
    setProvider(p);
    setModel(cur?.provider === p ? cur.model : '');
    setStt(cur?.provider === p ? cur.sttModel : acc.providers[p].stt);
    setEmbed(cur?.provider === p ? cur.embedModel : acc.providers[p].embed);
  };

  const submit = () => {
    setBusy(true);
    setErr(null);
    aiApi.saveKey({ provider, key: key.trim(), model: model.trim(), baseUrl: baseUrl.trim(), sttModel: sttModel.trim(), embedModel: embedModel.trim(), ...re })
      .then(() => { setKey(''); onSaved(); }, (e) => { setErr(msg(e)); setBusy(false); });
  };

  return (
    <form className="mb-3 rounded-lg border border-line p-3" onSubmit={(e) => { e.preventDefault(); submit(); }} aria-label="AI 키 넣기">
      <div className="mb-2 grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="AI 회사">
        {ORDER.map((p) => (
          <label key={p} className={`flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1.5 ${provider === p ? 'border-accent bg-accent/5' : 'border-line'}`}>
            <input type="radio" name="ai-provider" checked={provider === p} onChange={() => pick(p)} />
            <span className="min-w-0 flex-1 truncate">{acc.providers[p].label}{p === 'anthropic' && <span className="ml-1 text-[11px] text-accent">추천</span>}</span>
          </label>
        ))}
        {free && !freeNow && (
          <button
            type="button"
            role="radio"
            aria-checked={false}
            disabled={!free.available}
            onClick={() => setFreeOpen(true)}
            className="col-span-2 flex items-center gap-2 rounded-md border border-dashed border-line px-2 py-1.5 text-left enabled:hover:border-accent disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span className="inline-block size-[13px] shrink-0 rounded-full border border-ink-3" />
            <span className="min-w-0 flex-1 truncate">Gemini 무료 (기본 키)<span className="ml-1 text-[11px] text-accent">키 없이 · 무료</span></span>
            <span className="shrink-0 text-[11px] text-ink-3">{free.available ? '누르면 안내' : '서버에 무료 키 없음'}</span>
          </button>
        )}
      </div>
      {free && !free.available && !freeNow && <p className="-mt-1 mb-2 text-[11px] text-ink-3">Gemini 무료(기본 키)는 서버 관리자가 서버 설정(NOTE_GEMINI_FREE_KEY)에 무료 키를 넣으면 고를 수 있습니다.</p>}
      {freeOpen && <FreeNoticeDialog acc={acc} onDone={() => { setFreeOpen(false); onSaved(); }} onCancel={() => setFreeOpen(false)} />}
      {provider === 'custom' && (
        <label className="mb-2 block">
          <span className="mb-0.5 block text-[12px] text-ink-3">AI 서버 주소 (OpenAI 호환, …/v1까지) 예) https://openrouter.ai/api/v1</span>
          <input className={input} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://openrouter.ai/api/v1" aria-label="AI 서버 주소" />
          <span className="mt-0.5 block text-[11px] text-ink-3">집 안 네트워크 주소(Ollama 등)는 서버 관리자가 허용한 경우에만 됩니다.</span>
        </label>
      )}
      <label className="mb-2 block">
        <span className="mb-0.5 flex items-center gap-1 text-[12px] text-ink-3">
          API 키{sameProvider && ' (비우면 저장된 키 그대로)'}{provider === 'custom' && ' (필요 없으면 비움)'}
          {spec.console && <a href={spec.console} target="_blank" rel="noreferrer noopener" className="ml-auto flex items-center gap-0.5 text-accent hover:underline">키 만들기 <ExternalLink size={11} /></a>}
        </span>
        <input type="password" autoComplete="off" spellCheck={false} className={`${input} font-mono`} value={key} onChange={(e) => setKey(e.target.value)} placeholder={provider === 'anthropic' ? 'sk-ant-…' : provider === 'openai' ? 'sk-…' : provider === 'gemini' ? 'AIza…' : ''} aria-label="API 키" />
      </label>
      <label className="mb-2 block">
        <span className="mb-0.5 block text-[12px] text-ink-3">모델{spec.model && ` (비우면 ${spec.model})`}</span>
        <input className={input} value={model} onChange={(e) => setModel(e.target.value)} placeholder={spec.model || '예) meta-llama/llama-4, llama3.2'} aria-label="모델" />
      </label>
      {provider !== 'anthropic' && (
        <details className="mb-2">
          <summary className="cursor-pointer text-[12px] text-ink-2">받아쓰기·의미 검색도 이 키로</summary>
          {(provider === 'openai' || provider === 'custom') && (
            <label className="mt-1 block">
              <span className="mb-0.5 block text-[12px] text-ink-3">받아쓰기 모델 (비우면 받아쓰기 끔)</span>
              <input className={input} value={sttModel} onChange={(e) => setStt(e.target.value)} placeholder={acc.providers.openai.stt} aria-label="받아쓰기 모델" />
            </label>
          )}
          <label className="mt-1 block">
            <span className="mb-0.5 block text-[12px] text-ink-3">의미 검색(임베딩) 모델 (비우면 서버 안 비교로)</span>
            <input className={input} value={embedModel} onChange={(e) => setEmbed(e.target.value)} placeholder={spec.embed || 'text-embedding-3-small'} aria-label="임베딩 모델" />
          </label>
        </details>
      )}
      {provider === 'anthropic' && <p className="mb-2 text-[12px] text-ink-3">Claude는 소리를 받지 않아 받아쓰기는 OpenAI 키나 서버 설정이 있어야 됩니다.</p>}
      <p className="mb-2 text-[12px] leading-5 text-ink-3">
        쓴 만큼 <b>이 키의 {spec.label.split(' ')[0]} 계정으로 요금이 나갑니다.</b>{provider === 'anthropic' && <> 잔액·사용량은 <a href="https://console.anthropic.com/" target="_blank" rel="noreferrer noopener" className="text-accent hover:underline">console.anthropic.com</a>에서 봅니다.</>}
        {' '}AI 회사 쪽에서도 사용 한도(월 지출 상한)를 걸어 두면 더 안전합니다. 저장하기 전에 키가 맞는지 실제로 확인합니다.
      </p>
      <ReauthFields acc={acc} value={re} onChange={setRe} />
      {err && <p role="alert" className="mt-2 text-danger">{err}</p>}
      <div className="mt-2 flex gap-2">
        <button type="submit" disabled={busy} className="rounded-md bg-ink px-3 py-1.5 text-[12px] text-app disabled:opacity-50">{busy ? '키 확인 중…' : '확인하고 저장'}</button>
        {onCancel && <button type="button" onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-[12px] hover:bg-surface">취소</button>}
      </div>
    </form>
  );
}

function NumberField({ label, value, onChange }: { label: string; value: number; onChange(v: number): void }) {
  return (
    <label className="block">
      <span className="mb-0.5 block text-[12px] text-ink-3">{label}</span>
      <input type="number" min={0} className={input} value={value} onChange={(e) => onChange(Math.max(0, Math.floor(Number(e.target.value) || 0)))} aria-label={label} />
    </label>
  );
}

function LimitsForm({ acc, onSaved }: { acc: AiAccount; onSaved(): void }) {
  const [p, setP] = useState<AiPrefs>(acc.prefs);
  const [re, setRe] = useState<Reauth>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setP(acc.prefs), [acc.prefs]);
  const changed = JSON.stringify(p) !== JSON.stringify(acc.prefs);
  const needRe = raisesSpend(acc.prefs, p);
  const save = (next: AiPrefs) => {
    setBusy(true);
    setErr(null);
    aiApi.savePrefs({ ...next, ...(raisesSpend(acc.prefs, next) ? re : {}) }).then(() => { setBusy(false); setRe({}); onSaved(); }, (e) => { setErr(msg(e)); setBusy(false); });
  };
  return (
    <div className="mb-3 rounded-lg border border-line p-3">
      <div className="mb-2 flex items-center gap-2">
        <h4 className="flex-1 font-semibold text-ink-2">한도·멈춤</h4>
        {acc.prefs.paused ? (
          <span className="flex items-center gap-1 text-[12px] text-danger"><PauseCircle size={14} /> AI 멈춤</span>
        ) : (
          <button disabled={busy} onClick={() => save({ ...acc.prefs, paused: true })} className="flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[12px] hover:bg-surface" aria-label="AI 멈추기"><PauseCircle size={14} /> AI 멈추기</button>
        )}
      </div>
      <p className="mb-2 text-[12px] text-ink-3">내 키로 보낼 수 있는 양입니다. 넘으면 AI가 잠시 멈춥니다. 0은 제한 없음. 줄이거나 멈추는 건 바로, 늘리거나 다시 켜는 건 본인 확인을 거칩니다.</p>
      <div className="grid grid-cols-3 gap-2">
        <NumberField label="하루 요청 수" value={p.dailyRequests} onChange={(v) => setP({ ...p, dailyRequests: v })} />
        <NumberField label="한 달 요청 수" value={p.monthlyRequests} onChange={(v) => setP({ ...p, monthlyRequests: v })} />
        <NumberField label="한 달 토큰" value={p.monthlyTokens} onChange={(v) => setP({ ...p, monthlyTokens: v })} />
      </div>
      <label className="mt-2 flex cursor-pointer items-center gap-2">
        <input type="checkbox" checked={p.paused} onChange={(e) => setP({ ...p, paused: e.target.checked })} aria-label="AI 멈춤" />
        <span>AI 멈춤 (켜 두면 이 계정의 모든 AI 요청을 막음)</span>
      </label>
      <label className="mt-1 flex cursor-pointer items-center gap-2">
        <input type="checkbox" checked={p.autoOcr} onChange={(e) => setP({ ...p, autoOcr: e.target.checked })} aria-label="첨부 자동 글자 인식" />
        <span>사진·PDF를 올리면 자동으로 글자 인식 (첨부마다 요금)</span>
      </label>
      {changed && needRe && <ReauthFields acc={acc} value={re} onChange={setRe} />}
      {err && <p role="alert" className="mt-2 text-danger">{err}</p>}
      {changed && (
        <button disabled={busy} onClick={() => save(p)} className="mt-2 flex items-center gap-1 rounded-md bg-ink px-3 py-1.5 text-[12px] text-app disabled:opacity-50">
          {acc.prefs.paused && !p.paused && <PlayCircle size={13} />} 한도 저장
        </button>
      )}
    </div>
  );
}

function Usage({ acc }: { acc: AiAccount }) {
  const { usage: u, prefs: p } = acc;
  const of = (n: number, max: number) => `${num(n)}${max ? ` / ${num(max)}` : ''}`;
  return (
    <div className="rounded-lg border border-line p-3" aria-label="AI 사용량">
      <h4 className="mb-2 font-semibold text-ink-2">사용량 (내 키)</h4>
      <div className="mb-2 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-md bg-panel p-2"><div className="text-[11px] text-ink-3">오늘 요청</div><div className="font-semibold">{of(u.today, p.dailyRequests)}</div></div>
        <div className="rounded-md bg-panel p-2"><div className="text-[11px] text-ink-3">이달 요청</div><div className="font-semibold">{of(u.month, p.monthlyRequests)}</div></div>
        <div className="rounded-md bg-panel p-2"><div className="text-[11px] text-ink-3">이달 토큰</div><div className="font-semibold">{of(u.tokens, p.monthlyTokens)}</div></div>
      </div>
      <p className="mb-2 text-[11px] text-ink-3">토큰은 AI 회사가 알려 준 값입니다. 정확한 요금은 AI 회사 관리 화면에서 확인하세요.</p>
      {acc.recent.length > 0 ? (
        <table className="w-full text-[12px]">
          <thead><tr className="text-left text-ink-3"><th className="font-normal">때</th><th className="font-normal">기능</th><th className="font-normal">모델</th><th className="text-right font-normal">토큰(입력/출력)</th><th className="text-right font-normal">결과</th></tr></thead>
          <tbody>
            {acc.recent.slice(0, 15).map((r, i) => (
              <tr key={i} className="border-t border-line">
                <td className="py-1">{when(r.at)}</td>
                <td>{FEATURE[r.feature.split(':')[0]] ?? r.feature}{r.source === 'server' && <span className="text-ink-3"> (서버 키)</span>}</td>
                <td className="max-w-[110px] truncate">{r.model}</td>
                <td className="text-right font-mono">{num(r.inputTokens)}/{num(r.outputTokens)}</td>
                <td className={`text-right ${r.status === 'error' ? 'text-danger' : 'text-ink-3'}`}>{r.status === 'ok' ? '완료' : r.status === 'error' ? '실패' : '…'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="text-[12px] text-ink-3">아직 쓴 기록이 없습니다.</p>}
    </div>
  );
}
