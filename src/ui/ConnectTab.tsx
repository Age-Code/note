/**
 * 환경설정 → 외부 AI 연결 (MCP): Claude 데스크톱·Claude Code 같은 AI 도구가 내 노트를 찾고 읽게(쓰기 허락 시 만들게) 하는 토큰.
 * 토큰 값은 만들 때 한 번만 보여 준다. 서버에는 해시만 남는다.
 */
import { useEffect, useState } from 'react';
import { Copy, KeyRound, Trash2 } from 'lucide-react';
import type { ApiToken } from '../core/ai';
import { aiApi, apiUrl, getSession, mailInApi } from '../db/server';
import type { MailIn } from '../core/mailin';
import { ClipperSection } from './ClipperSection';

const when = (t: number | null) => (t ? new Date(t).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }) : '아직 안 씀');

export function ConnectTab() {
  const [list, setList] = useState<ApiToken[] | null>(null);
  const [name, setName] = useState('');
  const [write, setWrite] = useState(false);
  const [made, setMade] = useState<ApiToken | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState('');
  const signedIn = !!getSession();
  const url = `${(apiUrl() || window.location.origin).replace(/\/$/, '')}/mcp`;

  const load = () => aiApi.tokens().then(setList, (e) => setError(e instanceof Error ? e.message : String(e)));
  useEffect(() => { if (signedIn) void load(); }, [signedIn]);

  if (!signedIn) return <div className="text-[13px]"><ClipperSection /><p className="text-ink-3">메일로 노트 넣기와 외부 AI 연결은 서버에 로그인했을 때 쓸 수 있습니다.</p></div>;

  const copy = (v: string, what: string) => void navigator.clipboard?.writeText(v).then(() => setCopied(what), () => {});
  const config = made?.token ? JSON.stringify({ mcpServers: { note: { type: 'http', url, headers: { Authorization: `Bearer ${made.token}` } } } }, null, 2) : '';
  const cli = made?.token ? `claude mcp add --transport http note ${url} --header "Authorization: Bearer ${made.token}"` : '';

  return (
    <div className="text-[13px]">
      <ClipperSection />
      <MailInSection />
      <h3 className="mb-1 mt-5 font-semibold text-ink-2">외부 AI 연결 (MCP)</h3>
      <p className="mb-3 leading-5 text-ink-3">
        MCP를 지원하는 AI 도구(Claude 데스크톱·Claude Code 등)에 아래 주소와 토큰을 넣으면, 그 AI가 내 노트를 찾아 읽을 수 있습니다.
        '쓰기 허락'을 켠 토큰은 새 노트를 만들고 노트 끝에 글을 덧붙일 수도 있습니다. 노트를 지우거나 바꿀 수는 없습니다.
        로그아웃해도 토큰은 그대로 살아 있으니, 더 쓰지 않는 토큰은 여기서 지우세요. 비밀번호를 재설정하면 모든 토큰이 함께 지워집니다.
      </p>
      <div className="mb-3 flex items-center gap-2 rounded-lg bg-panel px-3 py-2">
        <span className="shrink-0 text-ink-3">서버 주소</span>
        <code className="min-w-0 flex-1 truncate font-mono text-[12px]">{url}</code>
        <button onClick={() => copy(url, 'url')} aria-label="주소 복사" className="text-ink-2 hover:text-ink"><Copy size={14} /></button>
      </div>

      {made?.token && (
        <div role="status" className="mb-4 rounded-lg border border-accent/50 bg-accent/5 p-3">
          <div className="mb-1 font-semibold">'{made.name}' 토큰을 만들었습니다. 지금만 보입니다.</div>
          <div className="mb-2 flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded bg-app px-2 py-1 font-mono text-[12px]" aria-label="새 토큰">{made.token}</code>
            <button onClick={() => copy(made.token!, 'token')} className="shrink-0 rounded-md border border-line px-2 py-1 text-[12px] hover:bg-surface">복사</button>
          </div>
          <div className="mb-1 text-[12px] text-ink-3">Claude Code에서:</div>
          <div className="mb-2 flex items-start gap-2">
            <code className="min-w-0 flex-1 break-all rounded bg-app px-2 py-1 font-mono text-[11px]">{cli}</code>
            <button onClick={() => copy(cli, 'cli')} aria-label="명령 복사" className="shrink-0 text-ink-2 hover:text-ink"><Copy size={14} /></button>
          </div>
          <div className="mb-1 text-[12px] text-ink-3">설정 파일(JSON)로 넣는 도구에서:</div>
          <div className="flex items-start gap-2">
            <pre className="min-w-0 flex-1 overflow-x-auto rounded bg-app px-2 py-1 font-mono text-[11px]">{config}</pre>
            <button onClick={() => copy(config, 'config')} aria-label="설정 복사" className="shrink-0 text-ink-2 hover:text-ink"><Copy size={14} /></button>
          </div>
          {copied && <div className="mt-1 text-[12px] text-accent">복사했습니다.</div>}
        </div>
      )}

      <h3 className="mb-1 font-semibold text-ink-2">토큰</h3>
      <ul className="mb-3 space-y-1">
        {(list ?? []).map((t) => (
          <li key={t.id} className="flex items-center gap-2 rounded-lg border border-line px-2 py-1.5">
            <KeyRound size={14} className="shrink-0 text-ink-3" />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{t.name} <span className="text-[12px] text-ink-3">· {t.write ? '읽기·쓰기' : '읽기만'}</span></span>
              <span className="block text-[11px] text-ink-3">만듦 {when(t.created)} · 마지막 사용 {when(t.lastUsed)}</span>
            </span>
            <button aria-label={`'${t.name}' 토큰 지우기`} onClick={() => void aiApi.deleteToken(t.id).then(() => { if (made?.id === t.id) setMade(null); return load(); })} className="text-ink-3 hover:text-danger"><Trash2 size={14} /></button>
          </li>
        ))}
        {list && !list.length && <li className="text-[12px] text-ink-3">아직 토큰이 없습니다.</li>}
      </ul>
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        aiApi.createToken(name.trim(), write).then((t) => { setMade(t); setName(''); setWrite(false); setCopied(''); return load(); }, (er) => setError(er instanceof Error ? er.message : String(er)));
      }}>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="어디에 쓸지 (예: 회사 노트북 Claude)" aria-label="토큰 이름" className="h-8 min-w-[180px] flex-1 rounded-lg border border-line bg-editor px-2 outline-none focus:border-accent" />
        <label className="flex items-center gap-1 text-[12px] text-ink-2"><input type="checkbox" checked={write} onChange={(e) => setWrite(e.target.checked)} /> 쓰기 허락</label>
        <button type="submit" disabled={!name.trim()} className="h-8 rounded-lg bg-primary px-3 font-semibold text-on-primary disabled:opacity-50">토큰 만들기</button>
      </form>
      {error && <p role="alert" className="mt-2 text-[12px] text-danger">{error}</p>}
    </div>
  );
}

/** 메일로 노트 넣기: 내 받는 주소 */
function MailInSection() {
  const [m, setM] = useState<MailIn | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { void mailInApi.get().then(setM, () => setM({ enabled: false, address: null })); }, []);
  return (
    <section>
      <h3 className="mb-1 font-semibold text-ink-2">메일로 노트 넣기</h3>
      {!m ? null : !m.enabled ? (
        <p className="text-[12px] leading-5 text-ink-3">이 서버에는 받는 메일함이 설정되지 않았습니다. 서버 관리자가 NOTE_MAILIN_ADDRESS와 메일함(IMAP)을 넣으면 쓸 수 있습니다.</p>
      ) : (
        <>
          <p className="mb-2 text-[12px] leading-5 text-ink-3">이 주소로 메일을 보내거나 전달하면 노트가 됩니다. 제목이 노트 제목이고, 제목 끝에 '@노트북 #태그'를 붙이면 그곳에 넣습니다. 첨부도 같이 들어옵니다.</p>
          <div className="flex items-center gap-2 rounded-lg bg-panel px-3 py-2">
            <code className="min-w-0 flex-1 truncate font-mono text-[12px]" aria-label="내 노트 받는 주소">{m.address}</code>
            <button aria-label="받는 주소 복사" onClick={() => void navigator.clipboard?.writeText(m.address ?? '').then(() => setCopied(true), () => {})} className="text-ink-2 hover:text-ink"><Copy size={14} /></button>
          </div>
          <div className="mt-1 flex items-center gap-3 text-[12px]">
            {copied && <span className="text-accent">복사했습니다.</span>}
            <button onClick={() => { if (window.confirm('새 주소를 만들면 지금 주소로 보낸 메일은 더 이상 노트가 되지 않습니다. 바꿀까요?')) void mailInApi.reset().then(setM); }} className="text-ink-2 hover:underline">주소 새로 만들기</button>
          </div>
        </>
      )}
    </section>
  );
}
