/**
 * 홈 맨 위 '다음 노트 아이디어' (Evernote 홈의 Inspiration 줄과 같은 자리·구성).
 * 기본 템플릿 셋을 카드로 보여 주고 '노트 만들기'로 바로 만든다. ×로 하나씩 숨기며, 숨긴 것은 이 기기에 기억한다.
 * 그림은 우리 아이콘(색 상자)으로 그린다.
 */
import { useState, type ReactNode } from 'react';
import { BookMarked, Lightbulb, Plane, X } from 'lucide-react';

const KEY = 'sn.home.inspiration.hidden';
const ITEMS: { id: string; name: string; desc: string; icon: ReactNode; tint: string }[] = [
  { id: 'builtin:reading', name: '독서 목록', desc: '읽은 책과 인상 깊은 구절을 모아 두세요', icon: <BookMarked size={26} />, tint: '#5b7cfa' },
  { id: 'builtin:project', name: '아이디어', desc: '다음 프로젝트의 목표와 계획을 적어 보세요', icon: <Lightbulb size={26} />, tint: '#3dbb7a' },
  { id: 'builtin:trip', name: '여행 계획', desc: '일정표, 준비물, 예약 정보를 한곳에', icon: <Plane size={26} />, tint: '#f2673f' },
];

export function Inspiration({ onUse }: { onUse(id: string): void }) {
  const [hidden, setHidden] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } });
  const shown = ITEMS.filter((i) => !hidden.includes(i.id));
  if (!shown.length) return null;
  const hide = (id: string) => { const h = [...hidden, id]; setHidden(h); localStorage.setItem(KEY, JSON.stringify(h)); };
  return (
    <section aria-label="다음 노트 아이디어" className="mb-10 max-w-[1640px] pl-1">
      <h2 className="mb-5 text-[17px] font-semibold text-ink">다음 노트 아이디어</h2>
      <div className="grid grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-3">
        {shown.map((i) => (
          <div key={i.id} className="group relative flex items-center gap-5 pr-8">
            <span className="flex h-[60px] w-[60px] shrink-0 items-center justify-center rounded-2xl" style={{ background: `${i.tint}26`, color: i.tint }} aria-hidden>{i.icon}</span>
            <div className="min-w-0">
              <div className="text-[15px] font-semibold text-ink">{i.name}</div>
              <div className="mt-0.5 truncate text-[14px] text-ink-2">{i.desc}</div>
              <button onClick={() => onUse(i.id)} className="mt-0.5 text-[14px] font-semibold text-link hover:underline">노트 만들기</button>
            </div>
            <button onClick={() => hide(i.id)} title="숨기기" aria-label={`${i.name} 숨기기`} className="absolute right-0 top-0 flex h-6 w-6 items-center justify-center rounded text-ink-2 hover:bg-surface hover:text-ink"><X size={14} /></button>
          </div>
        ))}
      </div>
    </section>
  );
}
