/**
 * 환경설정 (계정 메뉴·사이드바의 톱니): 일반 · AI 기능 · 편집기 · 단축키. 설정은 내 모든 기기에 같이 적용(pref 'settings').
 * 새 소식(📣)도 여기 있다.
 */
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Keyboard, Megaphone, RotateCcw, Settings as Gear, X } from 'lucide-react';
import { addMemory, AI_LABELS, appSettings, EDITOR_LABELS, upsertPrompt, type AppSettings } from '../core/settings';
import { ConnectTab } from './ConnectTab';
import { AiKeySection } from './ai/AiKeySection';
import { APP_SHORTCUTS, comboFromEvent, conflicts, EDITOR_SHORTCUTS, effectiveShortcuts, showCombo, type ShortcutId } from '../core/shortcuts';
import { LATEST_RELEASE, RELEASES } from '../core/whatsNew';
import { PREF_GUIDS } from '../core/templates';
import { db } from '../db/db';
import { repo } from '../db/repo';
import { isMac } from '../desktop/platform';

export function useAppSettings(): AppSettings {
  const pref = useLiveQuery(() => db.prefs.get(PREF_GUIDS.settings), []);
  return appSettings(pref?.value);
}

export async function saveSettings(patch: (cur: AppSettings) => AppSettings) {
  const cur = appSettings((await db.prefs.get(PREF_GUIDS.settings))?.value);
  await repo.setPref('settings', patch(cur));
}

type Tab = 'ai' | 'editor' | 'keys' | 'connect' | 'news';

function Toggle({ on, label, hint, onChange }: { on: boolean; label: string; hint: string; onChange(v: boolean): void }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 py-2">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className="mt-1" aria-label={label} />
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] text-ink">{label}</span>
        <span className="block text-[12px] text-ink-3">{hint}</span>
      </span>
    </label>
  );
}

export function SettingsDialog({ onClose, initial = 'ai' }: { onClose(): void; initial?: Tab }) {
  const s = useAppSettings();
  const [tab, setTab] = useState<Tab>(initial);
  const [recording, setRecording] = useState<ShortcutId | null>(null);
  const keys = effectiveShortcuts(s.keys);
  const clash = new Set(conflicts(keys));

  useEffect(() => {
    if (tab === 'news' && s.seenWhatsNew !== LATEST_RELEASE) void saveSettings((c) => ({ ...c, seenWhatsNew: LATEST_RELEASE }));
  }, [tab, s.seenWhatsNew]);

  // 포커스가 창 밖에 있어도 Esc로 닫는다 (단축키를 받는 중에는 그쪽이 먼저)
  useEffect(() => {
    if (recording) return;
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [recording, onClose]);

  // 단축키 바꾸기: 누른 조합을 받는다 (Esc 취소, Backspace 끔)
  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') return setRecording(null);
      if (e.key === 'Backspace' || e.key === 'Delete') {
        void saveSettings((c) => ({ ...c, keys: { ...c.keys, [recording]: '' } }));
        return setRecording(null);
      }
      const combo = comboFromEvent(e, isMac);
      if (!combo) return;
      void saveSettings((c) => ({ ...c, keys: { ...c.keys, [recording]: combo } }));
      setRecording(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recording]);

  const tabBtn = (id: Tab, label: string) => (
    <button role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`h-8 rounded-full px-3 text-[13px] ${tab === id ? 'bg-ink text-app' : 'text-ink-2 hover:bg-surface'}`}>
      {label}
      {id === 'news' && s.seenWhatsNew !== LATEST_RELEASE && <span className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-primary align-middle" />}
    </button>
  );

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" role="dialog" aria-label="환경설정" onMouseDown={(e) => e.target === e.currentTarget && !recording && onClose()}>
      <div className="flex max-h-[calc(100vh-32px)] w-full max-w-[560px] flex-col rounded-2xl bg-app text-ink shadow-pop">
        <div className="flex items-center gap-2 px-6 pt-5">
          <Gear size={18} className="text-accent" />
          <h2 className="flex-1 text-[17px] font-semibold">환경설정</h2>
          <button aria-label="닫기" onClick={onClose} className="rounded-md p-1 text-ink-2 hover:bg-surface"><X size={18} /></button>
        </div>
        <div role="tablist" className="flex gap-1 px-5 pt-3">
          {tabBtn('ai', 'AI 기능')}
          {tabBtn('editor', '편집기')}
          {tabBtn('keys', '단축키')}
          {tabBtn('connect', '연결')}
          {tabBtn('news', '새 소식')}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 pt-3">
          {tab === 'ai' && (
            <div>
              <AiKeySection />
              <h3 className="mb-1 font-semibold text-ink-2 text-[13px]">기능별 켜고 끄기</h3>
              <p className="mb-2 text-[12px] leading-5 text-ink-3">끈 기능은 단추와 메뉴가 사라집니다. 내 모든 기기에 같이 적용됩니다.</p>
              {(Object.keys(AI_LABELS) as (keyof AppSettings['ai'])[]).map((k) => (
                <Toggle key={k} on={s.ai[k]} label={AI_LABELS[k][0]} hint={AI_LABELS[k][1]} onChange={(v) => void saveSettings((c) => ({ ...c, ai: { ...c.ai, [k]: v } }))} />
              ))}
              <PromptsEditor s={s} />
              <MemoryEditor s={s} />
            </div>
          )}
          {tab === 'connect' && <ConnectTab />}
          {tab === 'editor' && (
            <div>
              {(Object.keys(EDITOR_LABELS) as (keyof AppSettings['editor'])[]).map((k) => (
                <Toggle key={k} on={s.editor[k]} label={EDITOR_LABELS[k][0]} hint={EDITOR_LABELS[k][1]} onChange={(v) => void saveSettings((c) => ({ ...c, editor: { ...c.editor, [k]: v } }))} />
              ))}
            </div>
          )}
          {tab === 'keys' && (
            <div>
              <div className="mb-2 flex items-center gap-2">
                <Keyboard size={15} className="text-ink-3" />
                <p className="flex-1 text-[12px] text-ink-3">조합을 눌러 바꾸고, Backspace로 끄고, Esc로 취소합니다.</p>
                {s.keys && Object.keys(s.keys).length > 0 && (
                  <button onClick={() => void saveSettings((c) => ({ ...c, keys: {} }))} className="flex items-center gap-1 text-[12px] text-ink-2 hover:underline"><RotateCcw size={12} /> 처음대로</button>
                )}
              </div>
              <table className="w-full text-[13px]">
                <tbody>
                  {APP_SHORTCUTS.map((d) => (
                    <tr key={d.id} className="border-b border-line">
                      <td className="py-1.5">{d.label}</td>
                      <td className="py-1.5 text-right">
                        <button
                          aria-label={`${d.label} 단축키 바꾸기`}
                          onClick={() => setRecording(d.id)}
                          className={`min-w-[96px] rounded-md border px-2 py-1 font-mono text-[12px] ${recording === d.id ? 'border-accent text-accent' : clash.has(d.id) ? 'border-danger text-danger' : 'border-line text-ink'}`}
                        >{recording === d.id ? '누르세요…' : showCombo(keys[d.id], isMac)}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {clash.size > 0 && <p className="mt-2 text-[12px] text-danger">빨간 단축키는 같은 조합을 둘 이상이 씁니다. 먼저 정해진 것만 동작합니다.</p>}
              <h3 className="mb-1 mt-5 text-[13px] font-semibold text-ink-2">편집기</h3>
              <table className="w-full text-[13px]">
                <tbody>
                  {EDITOR_SHORTCUTS.map(([label, combo]) => (
                    <tr key={label} className="border-b border-line"><td className="py-1.5">{label}</td><td className="py-1.5 text-right font-mono text-[12px] text-ink-2">{combo.replace(/Mod/g, isMac ? '⌘' : 'Ctrl').replace(/Alt/g, isMac ? '⌥' : 'Alt').replace(/Shift/g, isMac ? '⇧' : 'Shift')}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {tab === 'news' && (
            <div className="space-y-5">
              {RELEASES.map((r) => (
                <section key={r.id}>
                  <div className="flex items-center gap-2"><Megaphone size={14} className="text-primary" /><h3 className="text-[15px] font-semibold">{r.title}</h3></div>
                  <div className="mb-1 text-[12px] text-ink-3">{r.date}</div>
                  <ul className="list-disc space-y-1 pl-5 text-[13px] leading-5 text-ink-2">{r.items.map((i) => <li key={i}>{i}</li>)}</ul>
                </section>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function PromptsEditor({ s }: { s: AppSettings }) {
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const list = s.prompts ?? [];
  return (
    <section className="mt-5">
      <h3 className="text-[13px] font-semibold text-ink-2">저장한 프롬프트</h3>
      <p className="mb-2 text-[12px] text-ink-3">AI 편집 창과 AI 비서에 단추로 나옵니다. 자주 시키는 일을 저장해 두세요.</p>
      <ul className="mb-2 space-y-1">
        {list.map((p) => (
          <li key={p.id} className="flex items-start gap-2 rounded-lg border border-line px-2 py-1.5 text-[13px]">
            <span className="min-w-0 flex-1"><b className="font-semibold">{p.name}</b><span className="block truncate text-[12px] text-ink-3">{p.text}</span></span>
            <button onClick={() => { setName(p.name); setText(p.text); }} className="text-[12px] text-ink-2 hover:underline">고치기</button>
            <button aria-label={`'${p.name}' 지우기`} onClick={() => void saveSettings((c) => ({ ...c, prompts: (c.prompts ?? []).filter((x) => x.id !== p.id) }))} className="text-ink-3 hover:text-danger"><X size={14} /></button>
          </li>
        ))}
      </ul>
      <form className="space-y-1.5" onSubmit={(e) => { e.preventDefault(); void saveSettings((c) => ({ ...c, prompts: upsertPrompt(c.prompts, { name, text }) })); setName(''); setText(''); }}>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="이름 (예: 블로그 글로)" aria-label="프롬프트 이름" className="h-8 w-full rounded-lg border border-line bg-editor px-2 text-[13px] outline-none focus:border-accent" />
        <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} rows={2} placeholder="AI에게 시킬 일 (예: 친근한 블로그 말투로 다시 써 줘)" aria-label="프롬프트 내용" className="w-full resize-none rounded-lg border border-line bg-editor px-2 py-1.5 text-[13px] outline-none focus:border-accent" />
        <button type="submit" disabled={!name.trim() || !text.trim()} className="h-8 rounded-lg bg-primary px-3 text-[13px] font-semibold text-on-primary disabled:opacity-50">프롬프트 저장</button>
      </form>
    </section>
  );
}

function MemoryEditor({ s }: { s: AppSettings }) {
  const [v, setV] = useState('');
  const list = s.aiMemory ?? [];
  return (
    <section className="mt-5">
      <h3 className="text-[13px] font-semibold text-ink-2">AI가 기억할 것</h3>
      <p className="mb-2 text-[12px] text-ink-3">AI 비서와 대화할 때마다 같이 보냅니다 (예: '나는 서울에 산다', '답은 짧게').</p>
      <ul className="mb-2 space-y-1">
        {list.map((m) => (
          <li key={m} className="flex items-start gap-2 text-[13px]">
            <span className="min-w-0 flex-1">{m}</span>
            <button aria-label={`'${m}' 잊기`} onClick={() => void saveSettings((c) => ({ ...c, aiMemory: (c.aiMemory ?? []).filter((x) => x !== m) }))} className="text-ink-3 hover:text-danger"><X size={14} /></button>
          </li>
        ))}
      </ul>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void saveSettings((c) => ({ ...c, aiMemory: addMemory(c.aiMemory, v) })); setV(''); }}>
        <input value={v} onChange={(e) => setV(e.target.value)} maxLength={300} placeholder="기억할 것" aria-label="기억할 것" className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-editor px-2 text-[13px] outline-none focus:border-accent" />
        <button type="submit" disabled={!v.trim()} className="h-8 rounded-lg bg-primary px-3 text-[13px] font-semibold text-on-primary disabled:opacity-50">더하기</button>
      </form>
    </section>
  );
}
