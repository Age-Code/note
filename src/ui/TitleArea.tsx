/**
 * 노트 제목 칸: 제목이 길면 줄 수만큼 높이가 늘어난다.
 * 칠 때만 높이를 맞추면, 긴 제목의 노트를 열었을 때(특히 좁은 화면) 첫 줄만 보이고 나머지가 잘린다.
 * 그래서 제목이 바뀔 때와 칸의 폭이 바뀔 때(창 크기·옆 칸 접기) 모두 다시 잰다.
 */
import { useEffect, useLayoutEffect, useRef, type ComponentProps } from 'react';

const fit = (el: HTMLTextAreaElement) => {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
};

export function TitleArea(props: Omit<ComponentProps<'textarea'>, 'rows' | 'ref' | 'className'> & { value: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { if (ref.current) fit(ref.current); }, [props.value, props.placeholder]);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return; // 높이만 바뀐 것은 우리가 한 것
      width = el.clientWidth;
      fit(el);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return <textarea ref={ref} rows={1} aria-label="노트 제목" {...props}
    className="mb-2 w-full resize-none overflow-hidden bg-transparent py-2 text-[30px] font-semibold leading-10 text-ink outline-none placeholder:text-ink-3" />;
}
