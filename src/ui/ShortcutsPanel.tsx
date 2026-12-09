/**
 * 단축키 패널 — Evernote 데스크톱 '도움말 › 단축키'(Ctrl+/)처럼 창 오른쪽에 붙는 목록.
 * 위: 제목 · 닫기 / 안내 + 바꾸기 / '단축키 찾기' 칸 / 접히는 묶음(키는 둥근 키캡).
 * 데스크톱은 메뉴 막대·탭·전역 단축키까지, 웹은 앱·편집기 단축키만 보여 준다.
 */
import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { APP_SHORTCUTS, EDITOR_SHORTCUTS, effectiveShortcuts, showCombo } from '../core/shortcuts';
import { isDesktop, isMac } from '../desktop/platform';
import { MENU_KEYS } from '../desktop/menu';
import { GLOBAL_KEYS } from '../desktop/Settings';
import { useAppSettings } from './Settings';

type Group = { title: string; rows: [string, string][] };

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

  const groups = useMemo<Group[]>(() => {
    const out: Group[] = [];
    if (isDesktop) {
      out.push({ title: '전역 (note가 뒤에 있어도)', rows: GLOBAL_KEYS.map(([l, mac, other]) => [l, isMac ? mac : other]) });
      for (const [title, test] of MENU_GROUPS) {
        const rows = MENU_KEYS.filter((k) => test(k.id) && (isMac ? k.mac : k.win)).map((k) => [k.label, isMac ? k.mac! : k.win!] as [string, string]);
        // 탭 1~9는 한 줄로
        const tabs = rows.filter(([l]) => /^탭 \d 선택$/.test(l));
        const rest = rows.filter(([l]) => !/^탭 \d 선택$/.test(l));
        if (tabs.length) rest.push(['탭 1~9 선택', isMac ? 'Mod+Ctrl+1~9' : 'Mod+1~9']);
        if (rest.length) out.push({ title, rows: rest });
      }
    }
    const keys = effectiveShortcuts(settings.keys);
    const shown = new Set(isDesktop ? MENU_KEYS.map((k) => k.label) : []);
    out.push({ title: '앱 (환경설정에서 바꿀 수 있음)', rows: APP_SHORTCUTS.filter((s) => keys[s.id] && !shown.has(s.label)).map((s) => [s.label, keys[s.id]]) });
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
      <div className="flex items-center gap-2 px-4 pb-5 text-[14px] text-ink-3">
        <span className="flex-1">앱 단축키는 환경설정에서 바꿀 수 있어요.</span>
        <button onClick={onCustomize} className="shrink-0 rounded px-1 text-[13px] text-accent hover:bg-surface">바꾸기</button>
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
              {open && g.rows.map(([label, combo]) => (
                <div key={label} className="flex h-[34px] items-center gap-2 px-2 text-[14px] font-medium">
                  <span className="min-w-0 flex-1 truncate" title={label}>{label}</span>
                  <Keys combo={combo} />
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
