/**
 * 환경설정 (계정 메뉴·사이드바의 톱니): 일반 · AI 기능 · 편집기 · 단축키. 설정은 내 모든 기기에 같이 적용(pref 'settings').
 * 새 소식(📣)도 여기 있다.
 */
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bell, CalendarDays, CalendarSync, CircleCheck, Clock, Download, Eye, EyeOff, FileStack, FolderSync, Hash, Layers, Paperclip, Star, Users, KeyRound, Keyboard, Lock, ShieldCheck, Megaphone, Plug, RotateCcw, Search, Settings as Gear, SlidersHorizontal, Sparkles, Upload, X } from 'lucide-react';
import { DailySettingsBody } from './home/HomePane';
import { exportNotesToEnex, importEnex } from '../db/enexIO';
import { useDialogs, useSafe } from './dialogs';
import { addMemory, AI_LABELS, appSettings, DEFAULT_SETTINGS, EDITOR_LABELS, TASK_REMINDER_CHOICES, upsertPrompt, type AppSettings } from '../core/settings';
import { FONTS, FONT_SIZES } from './formatKit';
import { ConnectTab } from './ConnectTab';
import { AiKeySection } from './ai/AiKeySection';
import { APP_SHORTCUTS, comboFromEvent, conflicts, EDITOR_SHORTCUTS, effectiveShortcuts, showCombo, type ShortcutId } from '../core/shortcuts';
import { LATEST_RELEASE, RELEASES } from '../core/whatsNew';
import { PREF_GUIDS } from '../core/templates';
import { db } from '../db/db';
import { repo } from '../db/repo';
import { isDesktop, isMac } from '../desktop/platform';
import { FolderSyncSection } from '../desktop/FolderSyncPane';
import { applyServer, globalShortcutsOn, menuBarHidden, NEW_TAB_LABEL, newTabStart, saveGlobalShortcuts, saveMenuBarHidden, saveNewTabStart, ServerForm, type NewTabStart } from '../desktop/Settings';
import { autostartEnabled, setAutostart } from '../desktop/bridge';
import { desktopServer } from '../db/server';
import { SIDEBAR_ITEMS, type SidebarItem } from '../core/settings';
import { TwoFactorDialog } from './TwoFactor';
import { AppLockDialog } from './AppLock';
import { CalendarConnect } from './planner/CalendarConnect';
import { sendPasswordReset, authMessage } from '../db/auth';

/** 단축키를 키 하나씩 작은 상자로 (Evernote 단축키 목록처럼) */
function Keys({ combo }: { combo: string }) {
  if (!combo || combo === '끔') return <span className="px-1 text-[12px] text-ink-3">끔</span>;
  const parts = combo.includes('+') ? combo.split('+') : [...combo.matchAll(/[⌘⌥⇧⌃]|[^⌘⌥⇧⌃]+/g)].map((m) => m[0]);
  return (
    <span className="inline-flex items-center gap-1">
      {parts.filter(Boolean).map((k, i) => <kbd key={i} className="min-w-[22px] rounded border border-line bg-surface px-1.5 py-px text-center font-sans text-[11px] font-semibold text-ink">{k}</kbd>)}
    </span>
  );
}

/** 앱을 열 때 처음 화면 (이 기기에만) — Evernote '새 탭을 열 때' */
function StartViewSection() {
  const [v, setV] = useState<string>(() => { try { return JSON.parse(localStorage.getItem('sn.startView') ?? '"home"'); } catch { return 'home'; } });
  const pick = (x: string) => { setV(x); localStorage.setItem('sn.startView', JSON.stringify(x)); };
  return (
    <Section title="앱을 열 때" desc="처음 보일 화면입니다. 이 기기에만 적용됩니다.">
      <div role="radiogroup" aria-label="앱을 열 때" className="grid max-w-[440px] grid-cols-2 gap-x-9 gap-y-3">
        {([['home', '홈에서 시작'], ['notes', '노트에서 시작'], ['last', '마지막으로 본 화면']] as const).map(([id, l]) => (
          <Radio key={id} name="st-start" checked={v === id} label={l} onChange={() => pick(id)} />
        ))}
      </div>
    </Section>
  );
}

/** 체크 상자 한 줄 (Evernote 설정 › 애플리케이션처럼) */
function Check({ on, label, hint, onChange, disabled }: { on: boolean; label: string; hint?: string; onChange(v: boolean): void; disabled?: boolean }) {
  return (
    <label className={`flex items-start gap-2.5 py-1.5 text-[14px] text-ink ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
      <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-[3px] h-4 w-4 shrink-0 accent-accent" />
      <span className="min-w-0">
        {label}
        {hint && <span className="mt-0.5 block text-[12px] leading-5 text-ink-3">{hint}</span>}
      </span>
    </label>
  );
}

/**
 * 데스크톱 앱 전용 항목 — Evernote 데스크톱 '설정 › 기본 설정 › 애플리케이션'과 같은 자리:
 * 체크 상자(자동 실행·메뉴 막대 숨기기·전역 단축키) → 새 탭을 열 때 → (모양은 아래 공통) → 서버 · 로컬 데이터.
 */
function DesktopAppPrefs({ part, email }: { part: 'top' | 'bottom'; email?: string | null }) {
  const [auto, setAuto] = useState<boolean | null>(null);
  const [bar, setBar] = useState(menuBarHidden);
  const [global, setGlobal] = useState(globalShortcutsOn);
  const [taken, setTaken] = useState<string[]>([]);
  const [start, setStart] = useState<NewTabStart>(newTabStart);
  const [editServer, setEditServer] = useState(false);
  const [dataDir, setDataDir] = useState('');
  useEffect(() => {
    if (part !== 'top') return;
    autostartEnabled().then(setAuto, () => setAuto(false));
  }, [part]);
  useEffect(() => {
    if (part !== 'bottom') return;
    import('@tauri-apps/api/path').then((m) => m.appDataDir()).then(setDataDir, () => setDataDir(''));
  }, [part]);
  if (part === 'top') return (
    <>
      <Section>
        <Check on={!!auto} disabled={auto === null} label="시작 시 note 자동 실행" hint="컴퓨터에 로그인하면 창 없이 트레이에서 시작합니다." onChange={(v) => { setAuto(v); void setAutostart(v).catch(() => setAuto(!v)); }} />
        {!isMac && <Check on={bar} label="메뉴 막대 숨기기" hint="Alt를 누르면 잠깐 보이고, 단축키는 그대로 동작합니다." onChange={(v) => { setBar(v); saveMenuBarHidden(v); }} />}
        <Check on={global} label="전역 단축키 사용" hint={taken.length ? `다른 앱이 이미 쓰고 있어 등록하지 못함: ${taken.join(', ')}` : 'note가 뒤에 있어도 빠른 메모·새 노트 창·검색을 엽니다.'} onChange={async (v) => { setGlobal(v); setTaken(await saveGlobalShortcuts(v)); }} />
      </Section>
      <Section title="새 탭을 열 때">
        <div role="radiogroup" aria-label="새 탭을 열 때" className="grid max-w-[440px] grid-cols-2 gap-x-9 gap-y-3">
          {(Object.keys(NEW_TAB_LABEL) as NewTabStart[]).map((k) => (
            <Radio key={k} name="st-newtab" checked={start === k} label={NEW_TAB_LABEL[k]} onChange={() => { setStart(k); saveNewTabStart(k); }} />
          ))}
        </div>
      </Section>
    </>
  );
  const server = desktopServer();
  return (
    <>
      <Section title="서버" desc={email ? `${server} · 바꾸려면 먼저 로그아웃하세요.` : server ? `${server}에 연결되어 있습니다.` : '연결 안 함 · 이 컴퓨터에만 저장합니다.'}>
        {!email && !editServer && (
          <div className="flex gap-2">
            <button onClick={() => setEditServer(true)} className="h-9 rounded-lg border border-line px-3 text-[14px] font-medium text-ink hover:bg-surface">{server ? '서버 바꾸기' : '서버 연결'}</button>
            {server && <button onClick={() => applyServer(null)} className="h-9 rounded-lg px-3 text-[14px] text-ink-2 hover:bg-surface">연결 끊기</button>}
          </div>
        )}
        {editServer && <div className="max-w-[440px]"><ServerForm onCancel={() => setEditServer(false)} /></div>}
      </Section>
      {dataDir && (
        <Section title="note 로컬 데이터">
          <input readOnly value={dataDir} aria-label="note 로컬 데이터 위치" onFocus={(e) => e.currentTarget.select()}
            className="h-10 w-full max-w-[520px] rounded-lg border border-line bg-transparent px-3 text-[13px] text-ink outline-none" />
        </Section>
      )}
    </>
  );
}

function PasswordReset({ email }: { email: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | string>('idle');
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button disabled={state === 'busy'} onClick={async () => {
        setState('busy');
        try { await sendPasswordReset(email); setState('sent'); } catch (e) { setState(authMessage(e)); }
      }} className="flex h-9 items-center gap-2 rounded-lg border border-line px-3 text-[14px] font-medium text-ink hover:bg-surface disabled:opacity-50"><KeyRound size={15} /> 비밀번호 재설정 메일 보내기</button>
      {state === 'sent' && <span role="status" className="text-[13px] text-ink-2">{email}로 보냈습니다.</span>}
      {state !== 'idle' && state !== 'busy' && state !== 'sent' && <span role="alert" className="text-[13px] text-danger">{state}</span>}
    </div>
  );
}

export function useAppSettings(): AppSettings {
  const pref = useLiveQuery(() => db.prefs.get(PREF_GUIDS.settings), []);
  return appSettings(pref?.value);
}

export async function saveSettings(patch: (cur: AppSettings) => AppSettings) {
  const cur = appSettings((await db.prefs.get(PREF_GUIDS.settings))?.value);
  await repo.setPref('settings', patch(cur));
}

export type SettingsTab = Tab;
type Tab = 'folders' | 'app' | 'templates' | 'calendar' | 'sidebar' | 'editor' | 'notebooks' | 'tasks' | 'security' | 'import' | 'ai' | 'personal' | 'keys' | 'connect' | 'news';
type Cat = 'prefs' | 'import' | 'folders' | 'ai' | 'security' | 'keys' | 'connect' | 'news';

/** Evernote 설정 창 구성: 왼쪽 분류 → (하위 탭이 있으면) 가운데 탭 → 오른쪽 내용 */
const CATS: { id: Cat; label: string; icon: typeof Gear; tabs: [Tab, string][] }[] = [
  { id: 'prefs', label: '환경설정', icon: SlidersHorizontal, tabs: [['app', '앱'], ['templates', '템플릿'], ['calendar', '캘린더'], ['sidebar', '사이드바'], ['editor', '노트'], ['notebooks', '노트북'], ['tasks', '작업']] },
  { id: 'import', label: '가져오기', icon: Download, tabs: [['import', '가져오기']] },
  ...(isDesktop ? [{ id: 'folders' as Cat, label: '폴더 동기화', icon: FolderSync, tabs: [['folders', '폴더 동기화']] as [Tab, string][] }] : []),
  { id: 'ai', label: 'AI', icon: Sparkles, tabs: [['ai', '기능'], ['personal', '개인화']] },
  { id: 'security', label: '로그인 및 보안', icon: ShieldCheck, tabs: [['security', '로그인 및 보안']] },
  { id: 'keys', label: '단축키', icon: Keyboard, tabs: [['keys', '단축키']] },
  { id: 'connect', label: '연결된 앱', icon: Plug, tabs: [['connect', '연결된 앱']] },
  { id: 'news', label: '새 소식', icon: Megaphone, tabs: [['news', '새 소식']] },
];
const catOf = (t: Tab) => CATS.find((c) => c.tabs.some(([id]) => id === t))!;

/** 설정 찾기: 낱말 → 그 설정이 있는 탭 */
const SEARCH_INDEX: [string, Tab][] = [
  ['테마 밝게 어둡게 다크 라이트 모양 시스템', 'app'], ...(isDesktop ? [['자동 실행 시작 메뉴 막대 전역 단축키 새 탭 서버 로컬 데이터', 'app'] as [string, Tab]] : []), ['데일리 노트 매일 템플릿', 'templates'],
  ['형광펜 색 파스텔 선명', 'editor'], ['기본 글꼴 글자 크기', 'editor'], ['취소선 체크리스트', 'editor'], ["'/' 슬래시 넣기", 'editor'], ["'@' 언급 멘션", 'editor'],
  [':이모지', 'editor'], ['= 계산', 'editor'], ['#태그 인라인 태그', 'editor'], ['떠 있는 서식 도구', 'editor'], ['떠 있는 목차', 'editor'], ['노트 너비', 'editor'],
  ['캘린더 연결 구글 아웃룩 구독 ics', 'calendar'], ['사이드바 보일 항목 숨기기', 'sidebar'], ['2단계 인증 비밀번호 앱 잠금 보안 로그인', 'security'],
  ['기본 노트북', 'notebooks'], ['작업 기본 알림 리마인더', 'tasks'], ['ENEX 가져오기 파일', 'import'], ...(isDesktop ? [['폴더 동기화 연결 자동 가져오기', 'folders'] as [string, Tab]] : []),
  ['AI 기능 켜기 끄기 키', 'ai'], ['저장한 프롬프트', 'personal'], ['AI가 기억할 것 메모리', 'personal'],
  ['단축키 키보드', 'keys'], ['MCP 토큰 외부 AI 연결', 'connect'], ['새 소식 업데이트', 'news'],
];

/** 오른쪽 토글 스위치 (켜짐 = 강조색) */
function Switch({ on, label, onChange }: { on: boolean; label: string; onChange(v: boolean): void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
      className={`relative h-[18px] w-[30px] shrink-0 rounded-full transition-colors ${on ? 'bg-accent' : 'bg-line'}`}>
      <span className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow transition-[left] ${on ? 'left-[14px]' : 'left-[2px]'}`} />
    </button>
  );
}

/** 한 줄 설정: 제목 + 회색 설명 + 오른쪽 스위치 */
function Toggle({ on, label, hint, onChange }: { on: boolean; label: string; hint?: string; onChange(v: boolean): void }) {
  return (
    <div className="flex items-center gap-4 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-semibold text-ink">{label}</div>
        {hint && <div className="mt-0.5 text-[13px] leading-5 text-ink-2">{hint}</div>}
      </div>
      <Switch on={on} label={label} onChange={onChange} />
    </div>
  );
}

/** 구역: 제목(14px) + 설명(12px 회색), 구역 사이는 1px 선 */
function Section({ title, desc, children }: { title?: string; desc?: string; children?: React.ReactNode }) {
  return (
    <section className="border-b border-line/70 py-5 first:pt-1 last:border-b-0">
      {title && <h4 className="text-[16px] font-bold text-ink">{title}</h4>}
      {desc && <p className="mt-1 text-[13px] leading-5 text-ink-2">{desc}</p>}
      {children && <div className={title || desc ? 'mt-3' : ''}>{children}</div>}
    </section>
  );
}

function Radio({ name, checked, label, onChange, children }: { name: string; checked: boolean; label: string; onChange(): void; children?: React.ReactNode }) {
  return (
    <label className="group flex cursor-pointer flex-col gap-2.5 text-[14px]">
      <span className="flex items-center gap-2 text-ink"><input type="radio" name={name} checked={checked} onChange={onChange} className="h-4 w-4 accent-accent" />{label}</span>
      {children && <span className={`block rounded-md ring-1 transition-shadow ${checked ? 'ring-accent' : 'ring-transparent group-hover:ring-line'}`}>{children}</span>}
    </label>
  );
}

export function SettingsDialog({ onClose, initial = 'app', appearance, email }: { onClose(): void; initial?: Tab; /** 로그인한 계정 (로그인 및 보안) */ email?: string | null; appearance?: { theme: 'light' | 'dark'; system?: boolean; setSystem?(v: boolean): void; setTheme(t: 'light' | 'dark'): void } }) {
  const s = useAppSettings();
  const [tab, setTab] = useState<Tab>(initial);
  const [q, setQ] = useState('');
  const [recording, setRecording] = useState<ShortcutId | null>(null);
  const [picking, setPicking] = useState(false);
  const [sub, setSub] = useState<null | 'twofa' | 'lock' | 'calendar'>(null);
  const keys = effectiveShortcuts(s.keys);
  const clash = new Set(conflicts(keys));
  const cat = catOf(tab);

  useEffect(() => {
    if (tab === 'news' && s.seenWhatsNew !== LATEST_RELEASE) void saveSettings((c) => ({ ...c, seenWhatsNew: LATEST_RELEASE }));
  }, [tab, s.seenWhatsNew]);

  // 포커스가 창 밖에 있어도 Esc로 닫는다 (단축키를 받는 중·템플릿 고르는 중에는 그쪽이 먼저)
  useEffect(() => {
    if (recording || picking) return;
    if (sub) {
      // 안쪽 창(2단계 인증·앱 잠금·캘린더 연결)이 열려 있으면 Esc는 그 창만 닫는다
      const onSubEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setSub(null); } };
      window.addEventListener('keydown', onSubEsc);
      return () => window.removeEventListener('keydown', onSubEsc);
    }
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [recording, picking, sub, onClose]);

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

  const hits = q.trim() ? SEARCH_INDEX.filter(([w]) => w.toLowerCase().includes(q.trim().toLowerCase())) : [];
  const tabLabel = (t: Tab) => catOf(t).tabs.find(([id]) => id === t)![1];
  const setEditor = (k: keyof AppSettings['editor'], v: boolean) => void saveSettings((c) => ({ ...c, editor: { ...c.editor, [k]: v } }));
  const ed = (k: keyof AppSettings['editor']) => <Toggle key={k} on={s.editor[k]} label={EDITOR_LABELS[k][0]} hint={EDITOR_LABELS[k][1]} onChange={(v) => setEditor(k, v)} />;

  return (
    <div className="sn-backdrop fixed inset-0 z-[70] flex items-center justify-center p-4" role="dialog" aria-label="환경설정" onMouseDown={(e) => e.target === e.currentTarget && !recording && onClose()}>
      <div className="flex h-[min(600px,calc(100vh-32px))] w-full max-w-[990px] flex-col overflow-hidden rounded-2xl bg-app text-ink shadow-modal">
        <div className="flex items-center px-6 pb-3 pt-5">
          <h2 className="flex-1 text-[20px] font-bold leading-7">설정</h2>
          <button aria-label="닫기" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-2 hover:bg-surface hover:text-ink"><X size={18} /></button>
        </div>
        <div className="flex min-h-0 flex-1">
          <nav aria-label="설정 분류" className="flex w-[200px] shrink-0 flex-col gap-0.5 overflow-y-auto px-3.5 pb-4 max-sm:w-[136px]">
            <label className="relative mb-2 block">
              <Search size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-3" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="설정 찾기" aria-label="설정 찾기"
                className="mb-2 h-10 w-full rounded-lg border border-line bg-transparent pl-3 pr-9 text-[14px] text-ink outline-none placeholder:text-ink-3 focus:border-accent" />
            </label>
            {CATS.map((c) => {
              const on = !q && cat.id === c.id;
              const Icon = c.icon;
              return (
                <button key={c.id} role="tab" aria-selected={on} onClick={() => { setQ(''); setTab(c.tabs[0][0]); }}
                  className={`flex h-12 w-full items-center gap-3 rounded-lg px-2.5 text-left text-[15px] font-semibold ${on ? 'text-accent' : 'text-ink-menu hover:bg-surface'}`}>
                  <Icon size={16} className="shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{c.label}</span>
                  {c.id === 'news' && s.seenWhatsNew !== LATEST_RELEASE ? <span className="h-1.5 w-1.5 rounded-full bg-primary" /> : on && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
                </button>
              );
            })}
          </nav>
          {!q && cat.tabs.length > 1 && (
            <div role="tablist" aria-label={cat.label} className="flex w-[160px] shrink-0 flex-col gap-1 border-l border-line/70 px-3 max-sm:hidden">
              {cat.tabs.map(([id, label]) => (
                <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
                  className={`flex h-10 w-full items-center rounded-lg px-3 text-left text-[14px] font-medium ${tab === id ? 'bg-surface text-ink' : 'text-ink hover:bg-surface/60'}`}>{label}</button>
              ))}
            </div>
          )}
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto border-l border-line/70 px-7 pb-8">
            {q ? (
              <Section title={`'${q}' 찾기`} desc={hits.length ? '누르면 그 설정으로 갑니다.' : '맞는 설정이 없습니다.'}>
                {hits.map(([w, t]) => (
                  <button key={w} onClick={() => { setQ(''); setTab(t); }} className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-[13px] hover:bg-surface">
                    <span className="text-ink-3">{catOf(t).label} ›</span><span className="text-ink">{tabLabel(t)}</span><span className="ml-auto truncate text-[12px] text-ink-3">{w}</span>
                  </button>
                ))}
              </Section>
            ) : (
              <>
                {cat.tabs.length > 1 && (
                  // 좁은 화면: 가운데 열 대신 위에 탭
                  <div className="mb-3 hidden gap-1 max-sm:flex">{cat.tabs.map(([id, label]) => <button key={id} onClick={() => setTab(id)} className={`h-7 rounded-full px-2.5 text-[12px] ${tab === id ? 'bg-surface text-ink' : 'text-ink-2'}`}>{label}</button>)}</div>
                )}
                {tab === 'app' && (
                  <>
                    {isDesktop && <DesktopAppPrefs part="top" />}
                    <Section title="모양" desc="앱 전체의 밝기를 고릅니다. 이 기기에만 적용됩니다.">
                      {appearance ? (
                        <div role="radiogroup" aria-label="모양" className="flex flex-col gap-3">
                          {appearance.setSystem && <Radio name="st-theme" checked={!!appearance.system} label="시스템 설정 사용" onChange={() => appearance.setSystem!(true)} />}
                          <div className="grid max-w-[440px] grid-cols-2 gap-9">
                          {(['light', 'dark'] as const).map((t) => (
                            <Radio key={t} name="st-theme" checked={!appearance.system && appearance.theme === t} label={t === 'light' ? '라이트 모드' : '다크 모드'} onChange={() => appearance.setTheme(t)}>
                              <ThemePreview dark={t === 'dark'} />
                            </Radio>
                          ))}
                          </div>
                        </div>
                      ) : <p className="text-[13px] text-ink-3">계정 메뉴에서 바꿀 수 있습니다.</p>}
                    </Section>
                    {!isDesktop && <StartViewSection />}
                    {isDesktop && <DesktopAppPrefs part="bottom" email={email} />}
                    <Section title="새 소식" desc="새 기능이 나오면 사이드바 확성기에 점이 생깁니다.">
                      <button onClick={() => setTab('news')} className="text-[13px] font-medium text-link hover:underline">새 소식 보기</button>
                    </Section>
                  </>
                )}
                {tab === 'templates' && (
                  <Section title="데일리 노트">
                    <DailySettingsBody picking={picking} setPicking={setPicking} />
                  </Section>
                )}
                {tab === 'calendar' && (
                  <Section title="다른 캘린더 연결" desc="구글·아웃룩 캘린더와 양방향으로 맞추거나, 구독 주소·.ics 파일로 일정을 가져옵니다.">
                    <button onClick={() => setSub('calendar')} className="flex h-9 items-center gap-2 rounded-lg border border-line px-3 text-[14px] font-medium text-ink hover:bg-surface"><CalendarSync size={15} /> 캘린더 연결 관리</button>
                  </Section>
                )}
                {tab === 'sidebar' && <SidebarPrefs s={s} />}
                {tab === 'security' && (
                  <>
                    <Section title="2단계 인증" desc="로그인할 때 비밀번호와 함께 인증 앱의 6자리 코드를 묻습니다.">
                      {email ? <button onClick={() => setSub('twofa')} className="flex h-9 items-center gap-2 rounded-lg border border-line px-3 text-[14px] font-medium text-ink hover:bg-surface"><ShieldCheck size={15} /> 2단계 인증 관리</button>
                        : <p className="text-[13px] text-ink-3">로그인하면 쓸 수 있습니다.</p>}
                    </Section>
                    <Section title="비밀번호" desc="재설정 메일의 링크에서 새 비밀번호를 정합니다.">
                      {email ? <PasswordReset email={email} /> : <p className="text-[13px] text-ink-3">로그인하면 쓸 수 있습니다.</p>}
                    </Section>
                    <Section title="앱 잠금" desc="자리를 비우면 이 기기에서 앱을 잠그고, 암호(또는 지문·얼굴)로 엽니다.">
                      <button onClick={() => setSub('lock')} className="flex h-9 items-center gap-2 rounded-lg border border-line px-3 text-[14px] font-medium text-ink hover:bg-surface"><Lock size={15} /> 앱 잠금 설정</button>
                    </Section>
                  </>
                )}
                {tab === 'editor' && (
                  <>
                    <NoteDefaults s={s} />
                    <Section title="편집기">{(['strikeDone', 'slash', 'mention', 'emoji', 'inlineCalc', 'hashTags'] as const).map(ed)}</Section>
                    <Section title="집중">{ed('hideBubble')}</Section>
                    <Section title="떠 있는 목차">{ed('floatToc')}</Section>
                    <Section title="노트 너비">
                      <div role="radiogroup" aria-label="노트 너비" className="grid max-w-[440px] grid-cols-2 gap-9">
                        <Radio name="st-width" checked={s.editor.fullWidth} label="창에 맞추기" onChange={() => setEditor('fullWidth', true)}><WidthPreview wide /></Radio>
                        <Radio name="st-width" checked={!s.editor.fullWidth} label="읽기 좋게" onChange={() => setEditor('fullWidth', false)}><WidthPreview /></Radio>
                      </div>
                    </Section>
                  </>
                )}
                {tab === 'notebooks' && <NotebookSettings />}
                {tab === 'tasks' && <TaskSettings s={s} />}
                {tab === 'import' && <ImportSection onDone={onClose} />}
                {tab === 'folders' && isDesktop && <FolderSyncSection />}
                {tab === 'ai' && (
                  <>
                    <Section><AiKeySection allOff={!Object.values(s.ai).some(Boolean)} onTurnAllOn={() => void saveSettings((c) => ({ ...c, ai: Object.fromEntries(Object.keys(c.ai).map((k) => [k, true])) as AppSettings['ai'] }))} /></Section>
                    <Section title="AI 기능" desc="AI 기능은 언제든 끌 수 있습니다. 끈 기능은 단추와 메뉴가 사라지고, 내 모든 기기에 같이 적용됩니다.">
                      <Toggle on={Object.values(s.ai).every(Boolean)} label="모든 기능 켜기" onChange={(v) => void saveSettings((c) => ({ ...c, ai: Object.fromEntries(Object.keys(c.ai).map((k) => [k, v])) as AppSettings['ai'] }))} />
                      <div className="my-2 border-t border-line/70" />
                      {(Object.keys(AI_LABELS) as (keyof AppSettings['ai'])[]).map((k) => (
                        <Toggle key={k} on={s.ai[k]} label={AI_LABELS[k][0]} hint={AI_LABELS[k][1]} onChange={(v) => void saveSettings((c) => ({ ...c, ai: { ...c.ai, [k]: v } }))} />
                      ))}
                    </Section>
                  </>
                )}
                {tab === 'personal' && (
                  <>
                    <Section title="저장한 프롬프트" desc="AI 편집 창과 AI 비서에 단추로 나옵니다. 자주 시키는 일을 저장해 두세요."><PromptsEditor s={s} /></Section>
                    <Section title="AI가 기억할 것" desc="AI 비서와 대화할 때마다 같이 보냅니다 (예: '나는 서울에 산다', '답은 짧게')."><MemoryEditor s={s} /></Section>
                  </>
                )}
                {tab === 'connect' && <ConnectTab />}
                {tab === 'keys' && (
                  <>
                    <Section title="앱 단축키" desc="조합을 눌러 바꾸고, Backspace로 끄고, Esc로 취소합니다.">
                      {s.keys && Object.keys(s.keys).length > 0 && (
                        <button onClick={() => void saveSettings((c) => ({ ...c, keys: {} }))} className="mb-1 flex items-center gap-1 text-[12px] text-ink-2 hover:underline"><RotateCcw size={12} /> 처음대로</button>
                      )}
                      <table className="w-full text-[13px]">
                        <tbody>
                          {APP_SHORTCUTS.map((d) => (
                            <tr key={d.id} className="border-b border-line/60 last:border-0">
                              <td className="py-2">{d.label}</td>
                              <td className="py-2 text-right">
                                <button
                                  aria-label={`${d.label} 단축키 바꾸기`}
                                  onClick={() => setRecording(d.id)}
                                  className={`inline-flex min-h-7 items-center gap-1 rounded-md px-1 py-0.5 hover:bg-surface ${recording === d.id ? 'text-accent ring-1 ring-accent' : clash.has(d.id) ? 'text-danger ring-1 ring-danger' : 'text-ink'}`}
                                >{recording === d.id ? <span className="px-1 text-[12px]">누르세요…</span> : <Keys combo={showCombo(keys[d.id], isMac)} />}</button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {clash.size > 0 && <p className="mt-2 text-[12px] text-danger">빨간 단축키는 같은 조합을 둘 이상이 씁니다. 먼저 정해진 것만 동작합니다.</p>}
                    </Section>
                    <Section title="편집기">
                      <table className="w-full text-[13px]">
                        <tbody>
                          {EDITOR_SHORTCUTS.map(([label, combo]) => (
                            <tr key={label} className="border-b border-line/60 last:border-0"><td className="py-2">{label}</td><td className="py-2 text-right"><Keys combo={combo.replace(/Mod/g, isMac ? '⌘' : 'Ctrl').replace(/Alt/g, isMac ? '⌥' : 'Alt').replace(/Shift/g, isMac ? '⇧' : 'Shift')} /></td></tr>
                          ))}
                        </tbody>
                      </table>
                    </Section>
                  </>
                )}
                {tab === 'news' && (
                  <>
                    {RELEASES.map((r) => (
                      <Section key={r.id} title={r.title} desc={r.date}>
                        <ul className="list-disc space-y-1 pl-5 text-[13px] leading-5 text-ink-2">{r.items.map((i) => <li key={i}>{i}</li>)}</ul>
                      </Section>
                    ))}
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      {sub === 'twofa' && email && <TwoFactorDialog email={email} onClose={() => setSub(null)} />}
      {sub === 'lock' && <AppLockDialog onClose={() => setSub(null)} />}
      {sub === 'calendar' && <CalendarConnect onClose={() => setSub(null)} />}
    </div>
  );
}

function ThemePreview({ dark }: { dark?: boolean }) {
  const c = dark ? { app: '#262626', ed: '#141414', ln: '#41403f' } : { app: '#f6f5f4', ed: '#ffffff', ln: '#dad9d8' };
  return (
    <span className="flex h-[106px] overflow-hidden rounded-md" style={{ background: c.app, boxShadow: `inset 0 0 0 1px ${c.ln}` }} aria-hidden>
      <span className="w-[28%] space-y-1 p-2">{[70, 50, 60].map((w) => <span key={w} className="block h-1.5 rounded" style={{ width: `${w}%`, background: c.ln }} />)}</span>
      <span className="m-1.5 flex-1 space-y-1 rounded p-2" style={{ background: c.ed }}>{[80, 95, 60].map((w) => <span key={w} className="block h-1.5 rounded" style={{ width: `${w}%`, background: c.ln }} />)}</span>
    </span>
  );
}

function WidthPreview({ wide }: { wide?: boolean }) {
  return (
    <span className="flex h-[72px] justify-center rounded-lg bg-editor p-2 ring-1 ring-inset ring-line" aria-hidden>
      <span className={`space-y-1.5 ${wide ? 'w-full' : 'w-1/2'}`}>{[100, 90, 100, 70].map((w, i) => <span key={i} className="block h-1.5 rounded bg-line" style={{ width: `${w}%` }} />)}</span>
    </span>
  );
}

/** 가져오기: ENEX 파일을 끌어 놓거나 고른다 */
function ImportSection({ onDone }: { onDone(): void }) {
  const { toast } = useDialogs();
  const safe = useSafe();
  const [over, setOver] = useState(false);
  const run = async (files: File[]) => {
    for (const f of files) {
      toast(`'${f.name}' 가져오는 중…`);
      const r = await safe(async () => importEnex(await f.text(), f.name));
      if (r) toast(`노트 ${r.notes.toLocaleString('ko-KR')}개${r.files ? `, 첨부 ${r.files.toLocaleString('ko-KR')}개` : ''}를 '${r.notebookName}' 노트북으로 가져왔습니다.`);
    }
    if (files.length) onDone();
  };
  const pick = () => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.enex,application/enex+xml,application/xml,text/xml', multiple: true });
    input.onchange = () => void run([...(input.files ?? [])]);
    input.click();
  };
  return (
    <>
      <Section title="내용 가져오기" desc="Evernote에서 내보낸 ENEX 파일을 노트로 바꿉니다. 파일마다 새 노트북이 하나 생깁니다." />
      <div
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void run([...e.dataTransfer.files].filter((f) => /\.enex$/i.test(f.name) || f.type.includes('xml'))); }}
        className={`flex h-[180px] flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed text-center ${over ? 'border-accent bg-accent/5' : 'border-line'}`}>
        <Download size={22} className="text-ink-3" />
        <p className="text-[14px] text-ink">파일을 여기에 끌어 놓거나 <button onClick={pick} className="font-medium text-link hover:underline">파일 고르기</button></p>
        <p className="text-[12px] text-ink-3">.enex</p>
      </div>
      <Section title="내보내기" desc="모든 노트를 ENEX 파일 하나로 내려받습니다. Evernote나 다른 앱으로 옮길 때 씁니다.">
        <button onClick={async () => {
          const all = await db.notes.filter((n) => n.active).primaryKeys();
          if (!all.length) return toast('내보낼 노트가 없습니다.');
          await safe(() => exportNotesToEnex(all, `note-전체-${new Date().toISOString().slice(0, 10)}`));
        }} className="flex h-9 items-center gap-2 rounded-lg border border-line px-3 text-[14px] font-medium text-ink hover:bg-surface"><Upload size={15} /> 모든 노트 ENEX로 내보내기</button>
      </Section>
    </>
  );
}

const field = 'h-8 rounded-lg border border-line bg-editor px-2 text-[13px] outline-none focus:border-accent';

/** 노트 기본 글꼴·크기·형광펜 (새로 쓰는 모든 노트 본문에 적용, 글에 직접 준 서식이 먼저) */
const HL_DOTS = { pastel: ['#fff3a3', '#ffd1e3', '#c9f2c7', '#c7e6ff', '#e3d4ff', '#ffdcc2'], bright: ['#ffe23d', '#ff8ac0', '#6fdc6a', '#62c3ff', '#b78cff', '#ffa65c'] };
function NoteDefaults({ s }: { s: AppSettings }) {
  const n = s.notes ?? DEFAULT_SETTINGS.notes!;
  const set = (patch: Partial<typeof n>) => void saveSettings((c) => ({ ...c, notes: { ...(c.notes ?? DEFAULT_SETTINGS.notes!), ...patch } }));
  return (
    <>
      <Section title="형광펜 색" desc="노트에서 형광펜으로 쓸 색 묶음을 고릅니다.">
        <div role="radiogroup" aria-label="형광펜 색" className="flex flex-col gap-3">
          {([['pastel', '파스텔'], ['bright', '선명'], ['both', '모두']] as const).map(([v, l]) => (
            <label key={v} className="flex cursor-pointer items-center gap-2.5 text-[14px] font-medium text-ink">
              <input type="radio" name="st-hl" checked={n.highlight === v} onChange={() => set({ highlight: v })} className="h-4 w-4 accent-accent" /><span className="w-[60px]">{l}</span>
              {v !== 'both' && <span className="flex gap-1.5">{HL_DOTS[v].map((c) => <span key={c} className="h-5 w-5 rounded-full" style={{ background: c }} />)}</span>}
            </label>
          ))}
        </div>
      </Section>
      <Section title="기본 글꼴" desc="모든 노트 본문의 기본 글꼴과 크기입니다. 글자에 직접 준 글꼴·크기가 먼저입니다.">
        <div className="flex items-center gap-2 text-[13px]">
          <span className="w-[72px] text-ink-2">본문</span>
          <select aria-label="기본 글꼴" value={n.font ?? ''} onChange={(e) => set({ font: e.target.value || null })} className={`${field} w-[150px]`}>
            {FONTS.map((f) => <option key={f.name} value={f.value ?? ''}>{f.name}</option>)}
          </select>
          <select aria-label="기본 글자 크기" value={n.size} onChange={(e) => set({ size: Number(e.target.value) })} className={`${field} w-[72px]`}>
            {FONT_SIZES.filter((z) => z >= 10 && z <= 30).map((z) => <option key={z} value={z}>{z}</option>)}
          </select>
          {(n.font || n.size !== 16) && <button aria-label="기본 글꼴 처음대로" title="처음대로" onClick={() => set({ font: null, size: 16 })} className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-2 hover:bg-surface"><RotateCcw size={14} /></button>}
        </div>
      </Section>
    </>
  );
}

/** 기본 노트북 (새 노트가 들어가는 곳) */
function NotebookSettings() {
  const nbs = useLiveQuery(() => db.notebooks.orderBy('name').toArray(), []) ?? [];
  const def = nbs.find((n) => n.isDefault);
  return (
    <Section title="기본 노트북" desc="노트북을 고르지 않고 만든 새 노트가 여기 들어갑니다. 웹 클리퍼도 이 노트북을 기본으로 씁니다.">
      <select aria-label="기본 노트북" value={def?.guid ?? ''} onChange={(e) => e.target.value && void repo.setDefaultNotebook(e.target.value)} className={`${field} w-full max-w-[320px]`}>
        {nbs.map((n) => <option key={n.guid} value={n.guid}>{n.name}</option>)}
      </select>
    </Section>
  );
}

/** 작업: 마감일을 정하면 기본 알림을 자동으로 단다 */
function TaskSettings({ s }: { s: AppSettings }) {
  const t = s.tasks ?? DEFAULT_SETTINGS.tasks!;
  const set = (patch: Partial<typeof t>) => void saveSettings((c) => ({ ...c, tasks: { ...(c.tasks ?? DEFAULT_SETTINGS.tasks!), ...patch } }));
  return (
    <Section title="기본 작업 알림">
      <Toggle on={t.autoReminders} label="작업 알림 자동으로 달기" hint="알림이 없는 작업에 마감일을 처음 정할 때 아래 알림을 답니다" onChange={(v) => set({ autoReminders: v })} />
      <fieldset disabled={!t.autoReminders} className="mt-1 space-y-2 text-[13px] disabled:opacity-50">
        <legend className="mb-2 text-[12px] text-ink-3">5개까지 고르기</legend>
        {TASK_REMINDER_CHOICES.map(([m, l]) => (
          <label key={m} className="flex items-center gap-2 text-ink">
            <input type="checkbox" className="accent-accent" checked={t.reminders.includes(m)} onChange={(e) => set({ reminders: e.target.checked ? [...t.reminders, m].sort((a, b) => a - b).slice(0, 5) : t.reminders.filter((x) => x !== m) })} />
            {l}
          </label>
        ))}
      </fieldset>
    </Section>
  );
}

function PromptsEditor({ s }: { s: AppSettings }) {
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const list = s.prompts ?? [];
  return (
    <div>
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
    </div>
  );
}

function MemoryEditor({ s }: { s: AppSettings }) {
  const [v, setV] = useState('');
  const list = s.aiMemory ?? [];
  return (
    <div>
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
    </div>
  );
}

const SIDEBAR_ICON: Partial<Record<SidebarItem, typeof Star>> = { shortcuts: Star, recent: Clock, tasks: CircleCheck, files: Paperclip, calendar: CalendarDays, templates: FileStack, tags: Hash, shared: Users, searches: Bell, spaces: Layers };

/** 사이드바 (Evernote Preferences › Sidebar): 위 체크 상자들 + '항목 고르기' 줄(눈 아이콘으로 숨기기) */
function SidebarPrefs({ s }: { s: AppSettings }) {
  const sb = s.sidebar ?? { hide: [] };
  const hidden = new Set(sb.hide);
  const save = (p: Partial<NonNullable<AppSettings['sidebar']>>) => void saveSettings((c) => ({ ...c, sidebar: { hide: [], ...c.sidebar, ...p } }));
  const setHidden = (k: SidebarItem, hide: boolean) => { const h = new Set(sb.hide); if (hide) h.add(k); else h.delete(k); save({ hide: [...h] }); };
  const check = (on: boolean, label: string, f: (v: boolean) => void) => (
    <label className="flex h-[33px] cursor-pointer items-center gap-2.5 text-[14px] text-ink">
      <input type="checkbox" checked={on} onChange={(e) => f(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" /> {label}
    </label>
  );
  return (
    <>
      <div className="flex flex-col pb-3">
        {check(!!sb.counts, '노트 수 보이기', (v) => save({ counts: v }))}
        {check(!hidden.has('recent'), '최근 노트 보이기', (v) => setHidden('recent', !v))}
        {check(!hidden.has('shortcuts'), '바로가기 보이기', (v) => setHidden('shortcuts', !v))}
        {check(sb.quick !== false, '작업·일정 만들기 단추 보이기', (v) => save({ quick: v }))}
      </div>
      <div className="-mx-1 border-t border-line/70 pt-4">
        <h3 className="text-[14px] font-semibold text-ink">항목 고르기</h3>
        <p className="mb-3 text-[13px] text-ink-2">숨긴 항목은 사이드바에서 빠집니다. 홈·노트·노트북은 늘 보입니다.</p>
        <div className="flex flex-col gap-1.5">
          {SIDEBAR_ITEMS.filter(([k]) => k !== 'recent' && k !== 'shortcuts').map(([k, label]) => {
            const I = SIDEBAR_ICON[k] ?? Star;
            const off = hidden.has(k);
            return (
              <div key={k} className={`flex h-[34px] items-center gap-2.5 rounded-lg bg-surface/70 px-2.5 text-[14px] font-medium ${off ? 'text-ink-3' : 'text-ink'}`}>
                <I size={15} className="text-ink-2" /> <span className="flex-1">{label}</span>
                <button onClick={() => setHidden(k, !off)} aria-label={off ? `${label} 보이기` : `${label} 숨기기`} aria-pressed={!off} title={off ? '보이기' : '숨기기'}
                  className="flex h-6 w-6 items-center justify-center rounded text-ink-2 hover:bg-line hover:text-ink">{off ? <EyeOff size={15} /> : <Eye size={15} />}</button>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}
