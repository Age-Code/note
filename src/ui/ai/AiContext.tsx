/**
 * AI 상태 (서버에 AI가 켜졌는지, 오늘 쓴 횟수)와 첨부에서 뽑은 글 모음(검색용)을 앱 전체에 나눠 준다.
 * 로그인하지 않았거나 서버에 키가 없으면 enabled=false — 화면은 AI 버튼을 숨긴다.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AiTextIndex, type AiStatus, type AiText } from '../../core/ai';
import { aiApi, getSession, onSession } from '../../db/server';
import { useAppSettings } from '../settingsStore';
import type { AppSettings } from '../../core/settings';

interface AiCtx {
  status: AiStatus | null;
  enabled: boolean;
  /** 기능별로 켜졌나 (서버 AI가 켜지고 환경설정에서 끄지 않음) */
  on: AppSettings['ai'];
  /** 첨부에서 뽑은 글 (바뀌면 version이 오른다) */
  texts: AiTextIndex;
  version: number;
  addText(t: AiText): void;
  refresh(): void;
}

const OFF = { edit: false, search: false, ocr: false, dictation: false, organize: false, assistant: false };
const Ctx = createContext<AiCtx>({ status: null, enabled: false, on: OFF, texts: new AiTextIndex(), version: 0, addText: () => {}, refresh: () => {} });
export const useAi = () => useContext(Ctx);

const storeKey = (userId: string) => `note.aiTexts.${userId}`;

function loadIndex(userId: string | null): AiTextIndex {
  if (!userId) return new AiTextIndex();
  try {
    return new AiTextIndex(JSON.parse(localStorage.getItem(storeKey(userId)) ?? '[]') as AiText[]);
  } catch {
    return new AiTextIndex();
  }
}

function saveIndex(userId: string, idx: AiTextIndex) {
  try {
    localStorage.setItem(storeKey(userId), JSON.stringify(idx.all()));
  } catch {
    /* 저장 공간이 모자라도 검색만 덜 될 뿐 */
  }
}

export function AiProvider({ children }: { children: ReactNode }) {
  const [userId, setUserId] = useState<string | null>(() => getSession()?.user.id ?? null);
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [version, setVersion] = useState(0);
  const idx = useRef<AiTextIndex>(loadIndex(userId));
  const settings = useAppSettings();

  useEffect(() => onSession((s) => setUserId(s?.user.id ?? null)), []);

  const refresh = useCallback(() => {
    if (!userId) {
      setStatus(null);
      return;
    }
    aiApi.status().then(setStatus, () => setStatus(null));
    aiApi.texts(idx.current.since).then((items) => {
      if (!items.length) return;
      idx.current.merge(items);
      saveIndex(userId, idx.current);
      setVersion((v) => v + 1);
    }, () => {});
  }, [userId]);

  useEffect(() => {
    idx.current = loadIndex(userId);
    setVersion((v) => v + 1);
    refresh();
    if (!userId) return;
    // 자동 글자 인식이 켜져 있으면 다른 기기가 올린 첨부의 글도 들어오므로 가끔 다시 받는다
    const t = window.setInterval(refresh, 5 * 60_000);
    return () => window.clearInterval(t);
  }, [userId, refresh]);

  const addText = useCallback((t: AiText) => {
    idx.current.merge([t]);
    if (userId) saveIndex(userId, idx.current);
    setVersion((v) => v + 1);
    setStatus((s) => (s ? { ...s, usedToday: s.usedToday + 1 } : s));
  }, [userId]);

  const value = useMemo<AiCtx>(
    () => {
      const enabled = !!status?.enabled;
      const on = Object.fromEntries(Object.entries(settings.ai).map(([k, v]) => [k, enabled && v])) as AppSettings['ai'];
      return { status, enabled, on, texts: idx.current, version, addText, refresh };
    },
    [status, version, addText, refresh, settings.ai],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
