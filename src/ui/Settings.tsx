/**
 * 환경설정 (계정 메뉴·사이드바의 톱니): 일반 · AI 기능 · 편집기 · 단축키. 설정은 내 모든 기기에 같이 적용(pref 'settings').
 * 새 소식(📣)도 여기 있다.
 */
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Keyboard, Megaphone, RotateCcw, Settings as Gear, X } from 'lucide-react';
import { addMemory, AI_LABELS, appSettings, DEFAULT_SETTINGS, EDITOR_LABELS, TASK_REMINDER_CHOICES, upsertPrompt, type AppSettings } from '../core/settings';
import { FONTS, FONT_SIZES } from './formatKit';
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

export type SettingsTab = Tab;
type Tab = 'editor' | 'notebooks' | 'tasks' | 'ai' | 'personal' | 'keys' | 'connect' | 'news';

/** 왼쪽 분류 (Evernote 설정 창: 환경설정 › 노트·노트북·작업, AI, 단축키, 연결, 새 소식) */
const NAV: { group: string; items: [Tab, string][] }[] = [
  { group: '환경설정', items: [['editor', '노트·편집기'], ['notebooks', '노트북'], ['tasks', '작업']] },
  { group: 'AI', items: [['ai', 'AI 기능'], ['personal', '개인화']] },
  { group: '그 밖', items: [['keys', '단축키'], ['connect', '연결'], ['news', '새 소식']] },
];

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
    <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`flex h-8 w-full items-center rounded-lg px-2.5 text-left text-[13px] ${tab === id ? 'bg-surface font-semibold text-ink' : 'text-ink-2 hover:bg-surface'}`}>
      <span className="flex-1">{label}</span>
      {id === 'news' && s.seenWhatsNew !== LATEST_RELEASE && <span className="inline-block h-1.5 w-1.5 rounded-full bg-primary" />}
    </button>
  );
  const title = NAV.flatMap((g) => g.items).find(([id]) => id === tab)?.[1] ?? '';

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" role="dialog" aria-label="환경설정" onMouseDown={(e) => e.target === e.currentTarget && !recording && onClose()}>
      <div className="flex h-[min(640px,calc(100vh-32px))] w-full max-w-[860px] overflow-hidden rounded-2xl bg-app text-ink shadow-pop">
        <nav role="tablist" aria-orientation="vertical" className="flex w-[200px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line px-3 py-4 max-sm:w-[132px]">
          <div className="mb-3 flex items-center gap-2 px-2"><Gear size={17} className="text-accent" /><h2 className="text-[16px] font-semibold">설정</h2></div>
          {NAV.map((g) => (
            <div key={g.group} className="mb-2">
              <div className="px-2.5 pb-1 text-[11px] font-semibold text-ink-3">{g.group}</div>
              {g.items.map(([id, label]) => tabBtn(id, label))}
            </div>
          ))}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 px-6 pt-5">
          <h3 className="flex-1 text-[17px] font-semibold">{title}</h3>
          <button aria-label="닫기" onClick={onClose} className="rounded-md p-1 text-ink-2 hover:bg-surface"><X size={18} /></button>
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
            </div>
          )}
          {tab === 'personal' && (
            <div>
              <PromptsEditor s={s} />
              <MemoryEditor s={s} />
            </div>
          )}
          {tab === 'notebooks' && <NotebookSettings />}
          {tab === 'tasks' && <TaskSettings s={s} />}
          {tab === 'connect' && <ConnectTab />}
          {tab === 'editor' && (
            <div>
              <NoteDefaults s={s} />
              <h4 className="mb-1 mt-4 text-[13px] font-semibold text-ink-2">편집기</h4>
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
    </div>
  );
}

const field = 'h-8 rounded-lg border border-line bg-editor px-2 text-[13px] outline-none focus:border-accent';

/** 노트 기본 글꼴·크기·형광펜 (새로 쓰는 모든 노트 본문에 적용, 글에 직접 준 서식이 먼저) */
function NoteDefaults({ s }: { s: AppSettings }) {
  const n = s.notes ?? DEFAULT_SETTINGS.notes!;
  const set = (patch: Partial<typeof n>) => void saveSettings((c) => ({ ...c, notes: { ...(c.notes ?? DEFAULT_SETTINGS.notes!), ...patch } }));
  return (
    <section>
      <h4 className="mb-1 text-[13px] font-semibold text-ink-2">노트</h4>
      <div className="grid grid-cols-[120px_1fr] items-center gap-y-2 text-[13px]">
        <label htmlFor="st-font">기본 글꼴</label>
        <select id="st-font" value={n.font ?? ''} onChange={(e) => set({ font: e.target.value || null })} className={field}>
          {FONTS.map((f) => <option key={f.name} value={f.value ?? ''}>{f.name}</option>)}
        </select>
        <label htmlFor="st-size">기본 글자 크기</label>
        <select id="st-size" value={n.size} onChange={(e) => set({ size: Number(e.target.value) })} className={field}>
          {FONT_SIZES.filter((z) => z >= 10 && z <= 30).map((z) => <option key={z} value={z}>{z}</option>)}
        </select>
        <span>형광펜 색</span>
        <div role="radiogroup" aria-label="형광펜 색" className="flex gap-3">
          {([['both', '모두'], ['pastel', '파스텔'], ['bright', '선명']] as const).map(([v, l]) => (
            <label key={v} className="flex items-center gap-1"><input type="radio" name="st-hl" checked={n.highlight === v} onChange={() => set({ highlight: v })} />{l}</label>
          ))}
        </div>
      </div>
      <p className="mt-1 text-[12px] text-ink-3">글자에 직접 준 글꼴·크기가 먼저입니다.</p>
    </section>
  );
}

/** 기본 노트북 (새 노트가 들어가는 곳) */
function NotebookSettings() {
  const nbs = useLiveQuery(() => db.notebooks.orderBy('name').toArray(), []) ?? [];
  const def = nbs.find((n) => n.isDefault);
  return (
    <section className="text-[13px]">
      <label htmlFor="st-defnb" className="mb-1 block font-semibold text-ink-2">기본 노트북</label>
      <p className="mb-2 text-[12px] text-ink-3">노트북을 고르지 않고 만든 새 노트가 여기 들어갑니다.</p>
      <select id="st-defnb" value={def?.guid ?? ''} onChange={(e) => e.target.value && void repo.setDefaultNotebook(e.target.value)} className={`${field} w-full max-w-[320px]`}>
        {nbs.map((n) => <option key={n.guid} value={n.guid}>{n.name}</option>)}
      </select>
    </section>
  );
}

/** 작업: 마감일을 정하면 기본 알림을 자동으로 단다 */
function TaskSettings({ s }: { s: AppSettings }) {
  const t = s.tasks ?? DEFAULT_SETTINGS.tasks!;
  const set = (patch: Partial<typeof t>) => void saveSettings((c) => ({ ...c, tasks: { ...(c.tasks ?? DEFAULT_SETTINGS.tasks!), ...patch } }));
  return (
    <section className="text-[13px]">
      <Toggle on={t.autoReminders} label="마감일을 정하면 알림 자동으로 달기" hint="알림이 없는 작업에 마감일을 처음 정할 때 아래 알림을 답니다" onChange={(v) => set({ autoReminders: v })} />
      <fieldset disabled={!t.autoReminders} className="mt-1 space-y-1 pl-7 disabled:opacity-50">
        <legend className="mb-1 text-[12px] text-ink-3">기본 알림 (여러 개 고를 수 있음)</legend>
        {TASK_REMINDER_CHOICES.map(([m, l]) => (
          <label key={m} className="flex items-center gap-2">
            <input type="checkbox" checked={t.reminders.includes(m)} onChange={(e) => set({ reminders: e.target.checked ? [...t.reminders, m].sort((a, b) => a - b).slice(0, 5) : t.reminders.filter((x) => x !== m) })} />
            {l}
          </label>
        ))}
      </fieldset>
    </section>
  );
}

function PromptsEditor({ s }: { s: AppSettings }) {
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const list = s.prompts ?? [];
  return (
    <section>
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
