/**
 * 긴 목록을 조금씩 그리기: 처음엔 step개만 그리고, 끝에 둔 표시(ref)가 화면 가까이 오면 더 그린다.
 * 노트 수천 개의 줄을 한꺼번에 그리면 목록을 열 때와 노트를 저장할 때마다 화면이 멈춘 듯 느려진다.
 * atLeast: 이만큼은 꼭 그린다 (고른 노트가 아래쪽에 있을 때). key가 바뀌면(다른 목록) 처음부터.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export function useGrowing(total: number, step: number, key = '', atLeast = 0) {
  const [state, setState] = useState({ key, n: step });
  const n = Math.max(state.key === key ? state.n : step, atLeast);
  const more = useCallback(() => setState((s) => ({ key, n: Math.max(s.key === key ? s.n : step, atLeast) + step })), [key, step, atLeast]);
  const ref = useRef<HTMLButtonElement>(null);
  const hasMore = total > n;
  useEffect(() => {
    const el = ref.current;
    if (!hasMore || !el || typeof IntersectionObserver === 'undefined') return;
    // n이 바뀔 때마다 다시 지켜본다: 더 그린 뒤에도 표시가 아직 가까이 있으면 이어서 그리게
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) more(); }, { rootMargin: '1200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, n, more]);
  return { limit: n, left: Math.max(0, total - n), hasMore, more, ref };
}
