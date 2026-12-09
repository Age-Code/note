/**
 * AI (계획서 6단계) — server/app/ai.py를 감싼다. 모델 호출과 키는 서버에만 있다.
 * 서버에 키가 없으면 status().enabled가 false이고, 화면은 AI 버튼을 숨긴다.
 */
import type { Http } from './api';

export interface AiStatus {
  enabled: boolean;
  model: string | null;
  /** 녹음 받아쓰기 서버가 설정됐는지 */
  transcribe: boolean;
  autoOcr: boolean;
  dailyLimit: number;
  usedToday: number;
}

export type AiAction =
  | 'summary' | 'bullets' | 'shorter' | 'longer' | 'rewrite' | 'fix' | 'formal' | 'continue' | 'title'
  | 'translate_en' | 'translate_ko' | 'table' | 'actions' | 'email' | 'custom' | 'cleanup' | 'meeting';

/** 고른 글에 쓰는 AI 편집 메뉴 (명세 ② §9 AI Edit: 요약·바꿔쓰기·오타 수정·이어쓰기·번역·형식 변환) */
export const AI_EDIT_GROUPS: { title: string; items: { action: AiAction; label: string }[] }[] = [
  { title: '요약', items: [{ action: 'summary', label: '짧게 요약' }, { action: 'bullets', label: '핵심 글머리표' }, { action: 'actions', label: '할 일 뽑기' }, { action: 'meeting', label: '회의록으로 요약' }] },
  { title: '다듬기', items: [{ action: 'rewrite', label: '자연스럽게 다듬기' }, { action: 'fix', label: '맞춤법·오타 고치기' }, { action: 'shorter', label: '더 짧게' }, { action: 'longer', label: '더 길게' }, { action: 'formal', label: '격식체로' }] },
  { title: '바꾸기', items: [{ action: 'translate_en', label: '영어로 번역' }, { action: 'translate_ko', label: '한국어로 번역' }, { action: 'table', label: '표로 정리' }, { action: 'email', label: '이메일 형식으로' }] },
  { title: '쓰기', items: [{ action: 'continue', label: '이어 쓰기' }] },
];

export const AI_LABEL: Record<AiAction, string> = {
  ...(Object.fromEntries(AI_EDIT_GROUPS.flatMap((g) => g.items.map((i) => [i.action, i.label]))) as Record<AiAction, string>),
  title: '제목 제안',
  custom: '직접 시키기',
  cleanup: '노트 정리',
};

export interface AiSearchResult {
  answer: string;
  results: { guid: string; title: string; reason: string }[];
}

/** 정리 비서 제안 하나 (바꿀 것만 들어 있다) */
export interface OrganizeSuggestion {
  guid: string;
  title: string;
  /** 옮길 노트북. guid가 null이면 새로 만든다 */
  notebook: { guid: string | null; name: string } | null;
  /** 붙일 태그. guid가 null이면 새 태그 */
  tags: { guid: string | null; name: string }[];
  newTitle: string | null;
  reason: string;
}

export const ORGANIZE_MAX = 30;

export interface AiText {
  hash: string;
  kind: 'ocr' | 'audio';
  text: string;
  updated: number;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  /** 답에 쓴 노트 (assistant만) */
  sources?: { guid: string; title: string }[];
}

/** 외부 AI 도구(MCP)용 개인 접근 토큰 */
export interface ApiToken {
  id: string;
  name: string;
  write: boolean;
  created: number;
  lastUsed: number | null;
  /** 만들 때 한 번만 */
  token?: string;
}

export class AiApi {
  constructor(private http: Http) {}
  async status(): Promise<AiStatus> {
    return (await this.http('GET', '/api/ai/status')) as AiStatus;
  }
  async edit(action: AiAction, o: { html?: string; context?: string; instruction?: string }): Promise<{ html?: string; text?: string }> {
    return (await this.http('POST', '/api/ai/edit', { action, html: o.html ?? '', context: o.context ?? '', instruction: o.instruction ?? '' })) as { html?: string; text?: string };
  }
  async chat(messages: ChatMessage[], o: { noteGuid?: string | null; memory?: string[] } = {}): Promise<{ answer: string; sources: { guid: string; title: string }[] }> {
    return (await this.http('POST', '/api/ai/chat', {
      messages: messages.slice(-30).map((m) => ({ role: m.role, content: m.content.slice(0, 8000) })),
      noteGuid: o.noteGuid ?? null,
      memory: o.memory ?? [],
    })) as { answer: string; sources: { guid: string; title: string }[] };
  }
  async tokens(): Promise<ApiToken[]> {
    return ((await this.http('GET', '/api/tokens')) as { tokens: ApiToken[] }).tokens;
  }
  async createToken(name: string, write: boolean): Promise<ApiToken> {
    return (await this.http('POST', '/api/tokens', { name, write })) as ApiToken;
  }
  async deleteToken(id: string): Promise<void> {
    await this.http('DELETE', `/api/tokens/${encodeURIComponent(id)}`);
  }
  async search(query: string): Promise<AiSearchResult> {
    return (await this.http('POST', '/api/ai/search', { query })) as AiSearchResult;
  }
  async organize(guids: string[]): Promise<{ suggestions: OrganizeSuggestion[] }> {
    return (await this.http('POST', '/api/ai/organize', { guids: guids.slice(0, ORGANIZE_MAX) })) as { suggestions: OrganizeSuggestion[] };
  }
  async recognize(hash: string, force = false): Promise<AiText> {
    return (await this.http('POST', '/api/ai/recognize', { hash, force })) as AiText;
  }
  async transcribe(hash: string, force = false): Promise<AiText> {
    return (await this.http('POST', '/api/ai/transcribe', { hash, force })) as AiText;
  }
  async texts(since = 0): Promise<AiText[]> {
    return (await this.http('GET', `/api/ai/texts?since=${since}`)) as AiText[];
  }
}

/** 첨부에서 뽑은 글 모음 (검색에 쓴다). since는 받은 것 중 가장 늦은 시각 */
export class AiTextIndex {
  private map = new Map<string, AiText>();
  since = 0;
  constructor(items: AiText[] = []) {
    this.merge(items);
  }
  merge(items: AiText[]) {
    for (const t of items) {
      this.map.set(t.hash, t);
      if (t.updated > this.since) this.since = t.updated;
    }
  }
  get(hash: string): AiText | undefined {
    return this.map.get(hash);
  }
  text(hash: string): string | undefined {
    return this.map.get(hash)?.text || undefined;
  }
  all(): AiText[] {
    return [...this.map.values()];
  }
  get size() {
    return this.map.size;
  }
}

/** HTML 안의 첨부 해시 (정리 결과가 첨부를 빠뜨리지 않았는지 확인용) */
export function htmlHashes(html: string): Set<string> {
  return new Set([...html.matchAll(/data-hash="([0-9a-f]{32})"/g)].map((m) => m[1]));
}
