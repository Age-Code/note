/**
 * 단축키 패널 — Evernote 데스크톱 '도움말 › 단축키'(Ctrl+/)처럼 창 오른쪽에 붙는 목록.
 * 위: 제목 · 닫기 / 안내 + 바꾸기 / '단축키 찾기' 칸 / 접히는 묶음(키는 둥근 키캡).
 * 데스크톱은 메뉴 막대·탭·전역 단축키까지, 웹은 앱·편집기 단축키만 보여 준다.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, MoreHorizontal, Search } from 'lucide-react';
import { APP_SHORTCUTS, comboFromEvent, conflicts, EDITOR_SHORTCUTS, effectiveShortcuts, showCombo, type ShortcutId } from '../core/shortcuts';
import { isDesktop, isMac } from '../desktop/platform';
import { MENU_KEYS } from '../desktop/menu';
import { GLOBAL_KEYS } from '../desktop/Settings';
import { saveSettings, useAppSettings } from './Settings';

/** [이름, 조합, 바꿀 수 있는 앱 단축키면 그 id] */
type Row = [string, string, ShortcutId?];
type Group = { title: string; rows: Row[] };

const MENU_GROUPS: [string, (id: string) => boolean][] = [
  ['만들기·파일', (id) => id.startsWith('new-') && id !== 'new-tab' || id === 'note-print'],
  ['노트', (id) => id.startsWith('note-') && id !== 'note-print'],
  ['보기·이동', (id) => ['reload', 'back', 'forward', 'zoom-reset', 'zoom-in', 'zoom-out', 'fullscreen', 'sidebar'].includes(id)],
  ['창·탭', (id) => id.includes('tab') || id === 'minimize'],
  ['일반', (id) => ['search', 'switch', 'scratch', 'paste-plain', 'settings', 'shortcuts'].includes(id)],
];

function Keys({ combo }: { combo: string }) {
  // 'Mod+Alt+1 / 2 / 3'처럼 여러 개면 / 로 나눠 보여 준다
  return (
    <span className="flex shrink-0 flex-wrap justify-end gap-1">
      {combo.split(' / ').map((c, i) => (
        <span key={i} className="flex items-center gap-0.5">
          {i > 0 && <span className="px-0.5 text-[11px] text-ink-3">/</span>}
          {c.split('+').map((p) => showCombo(p, isMac)).map((k, j) => (
            <kbd key={j} className="flex h-6 min-w-6 items-center justify-center rounded-[5px] border border-line px-1.5 font-sans text-[12px] font-semibold text-ink">{k}</kbd>
          ))}
        </span>
      ))}
    </span>
  );
}

export function ShortcutsPanel({ onClose, onCustomize }: { onClose(): void; onCustomize(): void }) {
  const settings = useAppSettings();
  const [q, setQ] = useState('');
  const [closed, setClosed] = useState<Set<string>>(new Set());
  // Evernote '조합을 클릭하여 편집하세요': 앱 단축키 조합을 누르면 새 조합을 받는다 (Esc 취소, Backspace 끔)
  const [recording, setRecording] = useState<ShortcutId | null>(null);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const clash = new Set(conflicts(effectiveShortcuts(settings.keys)));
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
  useEffect(() => {
    if (!menu) return;
    const out = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    document.addEventListener('mousedown', out);
    return () => document.removeEventListener('mousedown', out);
  }, [menu]);

  const groups = useMemo<Group[]>(() => {
    const out: Group[] = [];
    if (isDesktop) {
      out.push({ title: '전역 (note가 뒤에 있어도)', rows: GLOBAL_KEYS.map(([l, mac, other]) => [l, isMac ? mac : other]) });
      for (const [title, test] of MENU_GROUPS) {
        const rows = MENU_KEYS.filter((k) => test(k.id) && (isMac ? k.mac : k.win)).map((k) => [k.label, isMac ? k.mac! : k.win!] as Row);
        // 탭 1~9는 한 줄로
        const tabs = rows.filter(([l]) => /^탭 \d 선택$/.test(l));
        const rest = rows.filter(([l]) => !/^탭 \d 선택$/.test(l));
        if (tabs.length) rest.push(['탭 1~9 선택', isMac ? 'Mod+Ctrl+1~9' : 'Mod+1~9']);
        if (rest.length) out.push({ title, rows: rest });
      }
    }
    const keys = effectiveShortcuts(settings.keys);
    const shown = new Set(isDesktop ? MENU_KEYS.map((k) => k.label) : []);
    out.push({ title: '앱', rows: APP_SHORTCUTS.filter((s) => !shown.has(s.label)).map((s) => [s.label, keys[s.id], s.id] as Row) });
    out.push({ title: '편집기', rows: EDITOR_SHORTCUTS.map(([l, c]) => [l, c]) });
    return out;
  }, [settings.keys]);

  const term = q.trim().toLocaleLowerCase();
  const visible = groups
    .map((g) => ({ ...g, rows: term ? g.rows.filter(([l, c]) => l.toLocaleLowerCase().includes(term) || c.toLocaleLowerCase().includes(term)) : g.rows }))
    .filter((g) => g.rows.length);

  return (
    <aside role="dialog" aria-label="단축키" className="flex w-[390px] shrink-0 flex-col overflow-hidden rounded-tl-xl border-l border-t border-line/70 bg-app text-ink">
      <div className="flex items-center px-4 pb-2 pt-5">
        <h2 className="flex-1 text-[24px] font-bold leading-8">단축키</h2>
        <button onClick={onClose} className="rounded px-1.5 py-0.5 text-[13px] font-medium text-accent hover:bg-surface">닫기</button>
      </div>
      <div className="relative flex items-center gap-2 px-4 pb-5 text-[14px] text-ink-3">
        <span className="flex-1">조합을 클릭하여 편집하세요.</span>
        <button onClick={() => setMenu((m) => !m)} aria-label="단축키 메뉴" aria-expanded={menu} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-surface hover:text-ink"><MoreHorizontal size={16} /></button>
        {menu && (
          <div ref={menuRef} role="menu" className="absolute right-4 top-8 z-10 min-w-[200px] rounded-lg border border-line bg-editor p-1.5 shadow-pop">
            <button role="menuitem" onClick={() => { setMenu(false); void saveSettings((c) => ({ ...c, keys: {} })); }} className="block w-full rounded-md px-2.5 py-1.5 text-left text-[13px] font-medium text-ink-menu hover:bg-surface">모두 기본값으로 되돌리기</button>
            <button role="menuitem" onClick={() => { setMenu(false); onCustomize(); }} className="block w-full rounded-md px-2.5 py-1.5 text-left text-[13px] font-medium text-ink-menu hover:bg-surface">설정에서 단축키 보기</button>
          </div>
        )}
      </div>
      <label className="mx-4 mb-4 flex h-[38px] shrink-0 items-center gap-2 rounded-md px-3 ring-1 ring-line focus-within:ring-2 focus-within:ring-accent">
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="단축키 찾기" aria-label="단축키 찾기" className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-ink-3" />
        <Search size={15} className="text-ink-3" />
      </label>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4 pr-3">
        {visible.map((g) => {
          const open = !!term || !closed.has(g.title);
          return (
            <section key={g.title} className="mt-1">
              <button
                onClick={() => setClosed((s) => { const n = new Set(s); if (n.has(g.title)) n.delete(g.title); else n.add(g.title); return n; })}
                aria-expanded={open}
                className="flex w-full items-center gap-1 rounded px-2 py-1.5 text-left text-[11px] font-semibold text-ink-3 hover:bg-surface"
              >
                <span className="flex-1">{g.title}</span>
                {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
              {open && g.rows.map(([label, combo, id]) => (
                <div key={label} className="flex h-[34px] items-center gap-2 px-2 text-[14px] font-medium">
                  <span className={`min-w-0 flex-1 truncate ${id && clash.has(id) ? 'text-danger' : ''}`} title={id && clash.has(id) ? `${label} · 다른 단축키와 겹칩니다` : label}>{label}</span>
                  {id ? (
                    <button onClick={() => setRecording(recording === id ? null : id)} aria-label={`${label} 단축키 바꾸기`} title="눌러서 새 조합 입력 · Backspace 끔 · Esc 취소"
                      className={`rounded-md p-0.5 ${recording === id ? 'ring-2 ring-accent' : 'hover:bg-surface'}`}>
                      {recording === id ? <span className="px-1.5 text-[12px] text-accent">키를 누르세요…</span> : combo ? <Keys combo={combo} /> : <span className="px-1.5 text-[12px] text-ink-3">끔</span>}
                    </button>
                  ) : <Keys combo={combo} />}
                </div>
              ))}
            </section>
          );
        })}
        {!visible.length && <p className="px-2 py-6 text-center text-[13px] text-ink-3">“{q}”와 일치하는 단축키가 없어요.</p>}
      </div>
    </aside>
  );
}
