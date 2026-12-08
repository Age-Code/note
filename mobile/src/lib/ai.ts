/**
 * AI (6단계) — 휴대폰: AI 검색, 첨부에서 뽑은 글(사진 글자·받아쓰기)로 일반 검색.
 * 모델 호출과 키는 서버에만 있다. 서버에 키가 없으면 enabled=false라 화면에 나오지 않는다.
 */
import { useEffect, useState } from 'react';
import { AiApi, AiTextIndex, type AiStatus, type AiText } from '@core/ai';
import { createHttp } from '@core/api';
import * as store from './store';
import { getServerUrl, getSession } from './server';

export const aiApi = new AiApi(
  createHttp({
    get baseUrl() {
      return getServerUrl();
    },
    token: () => getSession()?.token ?? null,
    timeoutMs: 180_000,
  }),
);

/** 계정별로 기기에 받아 둔 첨부 글 */
const key = () => `aiTexts:${getSession()?.user.id ?? ''}`;
let index = new AiTextIndex();
let indexKey = '';
export function aiTexts(): AiTextIndex {
  if (indexKey !== key()) {
    indexKey = key();
    index = new AiTextIndex(store.getSetting<AiText[]>(indexKey) ?? []);
  }
  return index;
}

let status: AiStatus | null = null;
let fetched = 0;

/** 서버의 AI 상태와 새 첨부 글을 받아 온다 (1분에 한 번까지) */
export async function refreshAi(force = false): Promise<AiStatus | null> {
  if (!getSession() || !getServerUrl()) return (status = null);
  if (!force && Date.now() - fetched < 60_000) return status;
  fetched = Date.now();
  try {
    status = await aiApi.status();
    const idx = aiTexts();
    const items = await aiApi.texts(idx.since);
    if (items.length) {
      idx.merge(items);
      store.setSetting(indexKey, idx.all());
    }
  } catch {
    status = null;
  }
  return status;
}

export function useAiStatus(): AiStatus | null {
  const [s, setS] = useState<AiStatus | null>(status);
  useEffect(() => {
    let alive = true;
    refreshAi().then((x) => alive && setS(x));
    return () => {
      alive = false;
    };
  }, []);
  return s;
}

/** 방금 인식한 글을 기기 색인에 넣는다 (일반 검색에 바로 걸리게) */
export function rememberAiText(item: AiText) {
  const idx = aiTexts();
  idx.merge([item]);
  store.setSetting(indexKey, idx.all());
}
