/**
 * 홈 맨 위 '다음 노트 아이디어' (Evernote 홈의 Inspiration 줄과 같은 자리·구성).
 * 기본 템플릿 셋을 카드로 보여 주고 '노트 만들기'로 바로 만든다. ×로 하나씩 숨기며, 숨긴 것은 이 기기에 기억한다.
 * 그림은 우리 아이콘(색 상자)으로 그린다.
 */
import { useState, type ReactNode } from 'react';
import { X } from 'lucide-react';

/** 우리 그림 (단순한 색 도형): 공책 · 아이디어 종이 · 여행 가방 */
const ReadingArt = () => (
  <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden>
    <rect x="17" y="9" width="30" height="40" rx="3" fill="#f5c84c" transform="rotate(6 32 29)" />
    <rect x="11" y="8" width="30" height="41" rx="3" fill="#5b7cfa" />
    <rect x="17" y="15" width="18" height="9" rx="1.5" fill="#dfe6ff" />
    {[14, 22, 30, 38, 46].map((y) => <rect key={y} x="7" y={y - 2} width="8" height="3" rx="1.5" fill="#2b3a8f" />)}
  </svg>
);
const IdeaArt = () => (
  <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden>
    <path d="M10 12h30l6 6v28H10z" fill="#8cc152" />
    <path d="M40 12v6h6" fill="#6b9a3a" />
    <path d="M18 34c4-8 8 2 12-6" className="fill-none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
    <path d="M44 6l6 6-17 17-8 2 2-8z" fill="#f1f1f1" stroke="#3c3c3c" strokeWidth="1.5" strokeLinejoin="round" />
  </svg>
);
const TripArt = () => (
  <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden>
    <rect x="21" y="8" width="14" height="9" rx="3" className="fill-none" stroke="#c94f2a" strokeWidth="3" />
    <rect x="10" y="16" width="36" height="32" rx="6" fill="#f2673f" />
    <rect x="17" y="16" width="4" height="32" fill="#c94f2a" />
    <rect x="35" y="16" width="4" height="32" fill="#c94f2a" />
    <circle cx="16" cy="50" r="2.5" fill="#5a2a1a" /><circle cx="40" cy="50" r="2.5" fill="#5a2a1a" />
  </svg>
);

const KEY = 'sn.home.inspiration.hidden';
const ITEMS: { id: string; name: string; desc: string; icon: ReactNode }[] = [
  { id: 'builtin:reading', name: '독서 목록', desc: '읽은 책을 기록해 두세요', icon: <ReadingArt /> },
  { id: 'builtin:project', name: '아이디어', desc: '다음 프로젝트 아이디어를 모아 보세요', icon: <IdeaArt /> },
  { id: 'builtin:trip', name: '여행 계획', desc: '일정과 준비물을 한곳에 적어 두세요', icon: <TripArt /> },
];

export function Inspiration({ onUse }: { onUse(id: string): void }) {
  const [hidden, setHidden] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } });
  const shown = ITEMS.filter((i) => !hidden.includes(i.id));
  if (!shown.length) return null;
  const hide = (id: string) => { const h = [...hidden, id]; setHidden(h); localStorage.setItem(KEY, JSON.stringify(h)); };
  return (
    <section aria-label="다음 노트 아이디어" className="@container mb-9 pl-1">
      <h2 className="mb-2 text-[16px] font-semibold text-ink">다음 노트 아이디어</h2>
      <div className="grid grid-cols-1 gap-x-4 @[600px]:grid-cols-2 @[840px]:grid-cols-3">
        {shown.map((i) => (
          <div key={i.id} className="group relative flex h-[105px] items-center gap-4 pl-4 pr-8">
            <span className="flex h-[60px] w-[60px] shrink-0 items-center justify-center" aria-hidden>{i.icon}</span>
            <div className="min-w-0">
              <div className="truncate text-[14px] font-semibold text-ink">{i.name}</div>
              <div className="mt-0.5 truncate text-[13px] text-ink-2">{i.desc}</div>
              <button onClick={() => onUse(i.id)} className="mt-0.5 text-[13px] font-semibold text-link hover:underline">노트 만들기</button>
            </div>
            <button onClick={() => hide(i.id)} title="숨기기" aria-label={`${i.name} 숨기기`} className="absolute right-1 top-2 flex h-6 w-6 items-center justify-center rounded text-ink-2 hover:bg-surface hover:text-ink"><X size={14} /></button>
          </div>
        ))}
      </div>
    </section>
  );
}
