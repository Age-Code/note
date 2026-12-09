/**
 * 의미 검색 · 관련 노트 — server/app/semantic.py.
 * 서버에 임베딩(NOTE_EMBED_URL)이 있으면 뜻으로, 없으면 표현이 비슷한 노트를 찾는다(키 없이 됨). AI 키와는 상관없다.
 */
import { seg, type Http } from './api';
import type { Guid } from './types';

export type SemanticMode = 'embed' | 'ngram';

export interface SimilarNote {
  guid: Guid;
  title: string;
  score: number;
  snippet: string;
}

export interface SemanticResult {
  mode: SemanticMode;
  results: SimilarNote[];
  /** 임베딩이 실패해 n-gram으로 대신했을 때 */
  warning?: string;
}

export class SemanticApi {
  constructor(private http: Http) {}
  search(query: string, limit = 10) {
    return this.http('POST', '/api/semantic/search', { query, limit }) as Promise<SemanticResult>;
  }
  related(guid: Guid, n = 5) {
    return this.http('GET', `/api/semantic/related/${seg(guid)}?n=${n}`) as Promise<SemanticResult>;
  }
}

export const SEMANTIC_LABEL: Record<SemanticMode, string> = { embed: '뜻이 비슷한 노트', ngram: '내용이 비슷한 노트' };
