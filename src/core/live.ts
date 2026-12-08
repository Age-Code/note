/**
 * 실시간 반영 — 서버의 알림 스트림(server/app/live.py, Server-Sent Events)을 받는다.
 * EventSource는 로그인 머리글을 못 보내서 fetch 스트림으로 읽는다. 끊기면 1초부터 30초까지 늘려 가며 다시 붙는다.
 */
export interface LiveOptions {
  url: string;
  token?: () => string | null;
  onData(data: Record<string, unknown>): void;
  /** 연결됨/끊김 */
  onState?(connected: boolean): void;
  fetch?: typeof fetch;
}

/** 멈추는 함수를 돌려준다 */
export function listen(o: LiveOptions): () => void {
  const ctrl = new AbortController();
  const f = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  let wait = 1000;
  const sleep = (ms: number) => new Promise<void>((r) => {
    const t = setTimeout(r, ms);
    ctrl.signal.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true });
  });

  (async () => {
    while (!ctrl.signal.aborted) {
      try {
        const token = o.token?.() ?? null;
        const res = await f(o.url, { headers: { accept: 'text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}) }, signal: ctrl.signal, cache: 'no-store' });
        if (res.status === 401 || res.status === 403 || res.status === 404) {
          // 권한이 없거나 사라졌으면 다시 붙지 않는다
          o.onData({ gone: true, status: res.status });
          return;
        }
        if (!res.ok || !res.body) throw new Error(String(res.status));
        o.onState?.(true);
        wait = 1000;
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += value;
          let i: number;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n');
            if (!data) continue;
            try {
              const d = JSON.parse(data) as Record<string, unknown>;
              o.onData(d);
              if (d.gone) return;
            } catch {
              /* 모르는 형식은 건너뛴다 */
            }
          }
        }
      } catch {
        /* 아래에서 다시 시도 */
      }
      if (ctrl.signal.aborted) return;
      o.onState?.(false);
      await sleep(wait);
      wait = Math.min(wait * 2, 30_000);
    }
  })();

  return () => ctrl.abort();
}
