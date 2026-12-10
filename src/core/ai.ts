/**
 * AI (계획서 6단계) — server/app/ai.py를 감싼다. 모델 호출과 키는 서버에만 있다.
 * 서버에 키가 없으면 status().enabled가 false이고, 화면은 AI 버튼을 숨긴다.
 */
import type { Http } from './api';

export interface AiStatus {
  enabled: boolean;
  /** user: 내 키 · free: Gemini 무료(기본 키) · server: 서버 키 · null: 없음 */
  source?: 'user' | 'free' | 'server' | null;
  provider?: string | null;
  /** 꺼진 까닭: no_key(키 없음) · broken(키를 다시 넣어야 함) · free_off(서버의 무료 키가 빠짐) · paused(내가 멈춤) */
  reason?: 'no_key' | 'broken' | 'free_off' | 'paused' | null;
  paused?: boolean;
  /** 이 서버가 계정별 키를 받는지 */
  userKeys?: boolean;
  /** 지금 AI가 PDF 글자 인식을 할 수 있는지 */
  pdf?: boolean;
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

export type AiProviderKind = 'anthropic' | 'openai' | 'gemini' | 'custom';
/** 서버 주인이 넣은 무료 등급 Gemini 키를 같이 쓰는 선택 (키를 넣지 않음) */
export const AI_FREE = 'gemini_free' as const;
export type AiChoice = AiProviderKind | typeof AI_FREE;

/** Gemini 무료(기본 키)를 고를 때 보여 주고 동의를 받는 안내 */
export const FREE_NOTICE: string[] = [
  '이 선택지는 서버 운영자가 넣어 둔 Google Gemini 무료 등급 키 하나를 이 서버의 여러 계정이 같이 씁니다. 내 키를 넣지 않아도 되고 요금은 나가지 않습니다.',
  '무료 등급이라 한도가 작습니다. 계정마다 하루 정해진 횟수까지만 쓸 수 있고, 여러 사람이 동시에 쓰면 잠깐 막히거나 그날 사용량이 일찍 찰 수 있습니다.',
  'Google의 무료 등급 약관상, 보낸 글(노트 내용·질문)과 AI의 답이 Google 제품 개선에 쓰일 수 있고 사람이 검토할 수도 있습니다. 개인정보·비밀번호·회사 기밀 같은 민감한 노트에는 쓰지 마세요.',
  'AI 기능을 쓸 때 고른 글이나 노트 내용이 서버를 거쳐 Google로 보내집니다. 사진 글자 인식은 되지만 PDF 글자 인식·받아쓰기는 되지 않고, 첨부 자동 글자 인식은 하지 않습니다.',
  '서버 운영자가 키를 빼거나 Google이 무료 정책을 바꾸면 예고 없이 멈출 수 있습니다. 언제든 그만두거나 내 키로 바꿀 수 있습니다.',
];

/** 내 AI 키 정보 (키 자체는 서버 밖으로 나오지 않는다 — hint만) */
export interface AiKeyInfo {
  provider: AiChoice;
  model: string;
  baseUrl: string;
  hint: string;
  sttModel: string;
  embedModel: string;
  savedAt: number;
  broken: boolean;
}

export interface AiPrefs {
  paused: boolean;
  /** 0이면 제한 없음 */
  dailyRequests: number;
  monthlyRequests: number;
  monthlyTokens: number;
  autoOcr: boolean;
}

export interface AiCall {
  at: number;
  feature: string;
  source: 'user' | 'free' | 'server';
  model: string;
  inputTokens: number;
  outputTokens: number;
  status: 'ok' | 'error' | 'pending';
}

export interface AiAccount {
  userKeys: boolean;
  key: AiKeyInfo | null;
  prefs: AiPrefs;
  usage: { today: number; month: number; tokens: number; serverToday: number; serverDailyLimit: number };
  recent: AiCall[];
  serverAi: boolean;
  needs: { password: boolean; twoFactor: boolean };
  /** Gemini 무료(기본 키): 서버에 키가 있는지, 하루 한도·오늘 쓴 수 (키 자체는 오지 않음) */
  free?: { available: boolean; model: string; dailyLimit: number; usedToday: number };
  providers: Record<AiProviderKind, { label: string; model: string; stt: string; embed: string; console: string }>;
}

/** 키를 넣고·바꾸고·지우거나 한도를 올릴 때 다시 묻는 본인 확인 */
export interface Reauth {
  password?: string;
  code?: string;
  emailCode?: string;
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
  async account(): Promise<AiAccount> {
    return (await this.http('GET', '/api/ai/account')) as AiAccount;
  }
  async saveKey(o: { provider: AiProviderKind; model: string; baseUrl: string; key: string; sttModel: string; embedModel: string } & Reauth): Promise<{ key: AiKeyInfo }> {
    return (await this.http('PUT', '/api/ai/account/key', o)) as { key: AiKeyInfo };
  }
  /** Gemini 무료(기본 키) 고르기 — 안내에 동의해야. 내 키가 있으면 지워지므로 본인 확인 */
  async useFree(o: { agree: boolean } & Reauth): Promise<{ key: AiKeyInfo }> {
    return (await this.http('PUT', '/api/ai/account/free', o)) as { key: AiKeyInfo };
  }
  async deleteKey(r: Reauth): Promise<void> {
    await this.http('POST', '/api/ai/account/key/delete', r);
  }
  async savePrefs(p: AiPrefs & Reauth): Promise<{ prefs: AiPrefs }> {
    return (await this.http('PUT', '/api/ai/account/prefs', p)) as { prefs: AiPrefs };
  }
  async emailCode(): Promise<void> {
    await this.http('POST', '/api/ai/account/email-code');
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
