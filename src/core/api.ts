/**
 * 자체 서버(server/, FastAPI) 호출. 화면과 무관해서 브라우저와 테스트(Node)에서 같은 코드를 쓴다.
 * 오류는 서버가 준 한국어 문구(detail)와 HTTP 상태를 담은 ApiError로 던진다.
 */
export type Http = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown) => Promise<unknown>;

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface HttpOptions {
  /** 서버 주소. 빈 문자열이면 화면과 같은 주소 */
  baseUrl: string;
  /** 로그인 토큰 (없으면 로그인하지 않은 요청) */
  token?: () => string | null;
  /** 로그인했는데 401(만료·로그아웃됨)이 오면 */
  onUnauthorized?: () => void;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export function createHttp(o: HttpOptions): Http {
  const f = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  return async (method, path, body) => {
    const token = o.token?.() ?? null;
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    const json = body === undefined ? undefined : JSON.stringify(body);
    let res: Response;
    try {
      res = await f(`${o.baseUrl}${path}`, {
        method,
        headers,
        body: json,
        // 본문이 큰 노트도 파일처럼 크기만큼 더 기다린다 (한글은 글자당 3바이트)
        signal: AbortSignal.timeout(uploadTimeout((json?.length ?? 0) * 3, o.timeoutMs ?? 60_000)),
      });
    } catch {
      throw new ApiError('서버에 연결하지 못했습니다. 인터넷 연결을 확인하세요.', 0);
    }
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      if (res.status === 401 && token) o.onUnauthorized?.();
      const detail = data && typeof data === 'object' && 'detail' in data && typeof data.detail === 'string' ? data.detail : null;
      // 집 서버가 꺼지면 터널(Cloudflare)이 502·530 같은 오류 화면을 준다: 연결이 안 된 것으로 알린다
      if (!detail && (res.status === 502 || res.status === 503 || res.status === 504 || (res.status >= 520 && res.status <= 530)))
        throw new ApiError(`서버에 연결하지 못했습니다 (${res.status}). 서버가 꺼져 있을 수 있습니다. 이 기기에 저장한 것은 연결되면 올립니다.`, res.status);
      throw new ApiError(detail ?? `서버 오류 (${res.status})`, res.status);
    }
    return data;
  };
}

export const seg = (s: string) => encodeURIComponent(s);

/** 파일(바이트) 주고받기 — 첨부용. JSON이 아니라서 따로 둔다. */
export interface BinHttp {
  put(path: string, data: ArrayBuffer | Uint8Array, mime: string): Promise<void>;
  /** 없으면(404) null */
  get(path: string): Promise<{ data: ArrayBuffer; mime: string } | null>;
}

/**
 * 파일 하나를 올리는 데 줄 시간: 기본 2분, 큰 파일은 느린 연결(초당 30 KB)로도 끝날 만큼 더.
 * 2분으로 고정했을 때는 느린 연결에서 큰 파일이 매번 중간에 끊겨 끝내 올라가지 않았다.
 */
export const uploadTimeout = (bytes: number, base = 120_000) => Math.max(base, Math.ceil(bytes / 30));

export function createBinHttp(o: HttpOptions): BinHttp {
  const f = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const call = async (method: 'GET' | 'PUT', path: string, body?: ArrayBuffer | Uint8Array, mime?: string) => {
    const token = o.token?.() ?? null;
    const headers: Record<string, string> = {};
    if (mime) headers['content-type'] = mime;
    if (token) headers.authorization = `Bearer ${token}`;
    let res: Response;
    try {
      res = await f(`${o.baseUrl}${path}`, { method, headers, body: body as BodyInit | undefined, signal: AbortSignal.timeout(body ? uploadTimeout(body.byteLength, o.timeoutMs) : o.timeoutMs ?? 120_000) });
    } catch {
      throw new ApiError('서버에 연결하지 못했습니다. 인터넷 연결을 확인하세요.', 0);
    }
    return { res, token };
  };
  const fail = async (res: Response, token: string | null) => {
    if (res.status === 401 && token) o.onUnauthorized?.();
    let detail: string | null = null;
    try {
      const j = (await res.json()) as { detail?: unknown };
      if (typeof j.detail === 'string') detail = j.detail;
    } catch {
      /* 본문 없음 */
    }
    throw new ApiError(detail ?? `서버 오류 (${res.status})`, res.status);
  };
  return {
    async put(path, data, mime) {
      const { res, token } = await call('PUT', path, data, mime || 'application/octet-stream');
      if (!res.ok) await fail(res, token);
    },
    async get(path) {
      const { res, token } = await call('GET', path);
      if (res.status === 404) return null;
      if (!res.ok) await fail(res, token);
      return { data: await res.arrayBuffer(), mime: res.headers.get('content-type') ?? 'application/octet-stream' };
    },
  };
}
