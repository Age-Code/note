/**
 * 자체 서버(server/, FastAPI) 호출. 화면과 무관해서 브라우저와 테스트(Node)에서 같은 코드를 쓴다.
 * 오류는 서버가 준 한국어 문구(detail)와 HTTP 상태를 담은 ApiError로 던진다.
 */
export type Http = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown) => Promise<unknown>;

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
    let res: Response;
    try {
      res = await f(`${o.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(o.timeoutMs ?? 60_000),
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
      throw new ApiError(detail ?? `서버 오류 (${res.status})`, res.status);
    }
    return data;
  };
}

export const seg = (s: string) => encodeURIComponent(s);
