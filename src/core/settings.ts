/**
 * 환경설정 (공용 설정 pref 'settings' — 내 모든 기기에 같이 적용).
 * AI 기능은 하나씩 끌 수 있고, 꺼진 기능은 단추·메뉴가 사라진다(명세 00 'AI 기능은 환경설정에서 기능별로').
 */
import type { ShortcutId } from './shortcuts';

export interface AppSettings {
  ai: {
    /** AI 편집(요약·바꿔쓰기…)·회의 요약 */
    edit: boolean;
    /** AI로 찾기·의미 검색·관련 노트 */
    search: boolean;
    /** 사진·PDF 글자 인식 */
    ocr: boolean;
    /** 녹음 받아쓰기 */
    dictation: boolean;
    /** 정리 비서 */
    organize: boolean;
    /** AI 도우미(채팅) */
    assistant: boolean;
  };
  editor: {
    /** = 계산 */
    inlineCalc: boolean;
    /** 본문의 #태그 */
    hashTags: boolean;
    /** :이모지 */
    emoji: boolean;
    /** 오른쪽에 떠 있는 목차 */
    floatToc: boolean;
    /** 노트 너비: 창 너비에 맞춰 넓게 (끄면 읽기 좋은 너비) */
    fullWidth: boolean;
  };
  /** 바꾼 앱 단축키 (''는 끔) */
  keys?: Partial<Record<ShortcutId, string>>;
  /** 새 소식에서 마지막으로 본 판 */
  seenWhatsNew?: string;
  /** 저장한 AI 프롬프트 (AI 편집 창에 단추로) */
  prompts?: SavedPrompt[];
  /** AI가 기억할 것 (AI 비서에 늘 같이 보낸다) */
  aiMemory?: string[];
}

export interface SavedPrompt {
  id: string;
  name: string;
  text: string;
}

export const PROMPT_MAX = 30;
export const MEMORY_MAX = 50;

/** 저장한 프롬프트 더하기·고치기 (이름이 같으면 바꾼다) */
export function upsertPrompt(list: SavedPrompt[] | undefined, p: Omit<SavedPrompt, 'id'> & { id?: string }): SavedPrompt[] {
  const cur = list ?? [];
  const name = p.name.trim().slice(0, 40);
  const text = p.text.trim().slice(0, 1000);
  if (!name || !text) return cur;
  const i = cur.findIndex((x) => (p.id ? x.id === p.id : x.name === name));
  const item = { id: p.id ?? (i >= 0 ? cur[i].id : Math.random().toString(36).slice(2, 10)), name, text };
  if (i >= 0) return cur.map((x, j) => (j === i ? item : x));
  return [...cur, item].slice(-PROMPT_MAX);
}

/** 기억 더하기 (같은 말은 한 번만, 300자까지) */
export function addMemory(list: string[] | undefined, fact: string): string[] {
  const f = fact.trim().slice(0, 300);
  const cur = list ?? [];
  if (!f || cur.includes(f)) return cur;
  return [...cur, f].slice(-MEMORY_MAX);
}

export const DEFAULT_SETTINGS: AppSettings = {
  ai: { edit: true, search: true, ocr: true, dictation: true, organize: true, assistant: true },
  editor: { inlineCalc: true, hashTags: true, emoji: true, floatToc: false, fullWidth: false },
};

export function appSettings(v: unknown): AppSettings {
  const o = (v ?? {}) as Partial<AppSettings>;
  return { ...DEFAULT_SETTINGS, ...o, ai: { ...DEFAULT_SETTINGS.ai, ...(o.ai ?? {}) }, editor: { ...DEFAULT_SETTINGS.editor, ...(o.editor ?? {}) } };
}

export const AI_LABELS: Record<keyof AppSettings['ai'], [string, string]> = {
  edit: ['AI 편집', '고른 글 요약·바꿔쓰기·맞춤법·번역, 회의 요약'],
  search: ['AI 검색', 'AI로 찾기, 의미 검색, 관련 노트'],
  ocr: ['글자 인식', '사진·PDF 속 글자를 읽어 검색에 넣기'],
  dictation: ['받아쓰기', '녹음을 글로 옮기기'],
  organize: ['정리 비서', '노트북·태그·제목 제안'],
  assistant: ['AI 비서', '내 노트를 보고 답하는 대화 (사이드바 · ⌥⌘A / Ctrl+Alt+A)'],
};
export const EDITOR_LABELS: Record<keyof AppSettings['editor'], [string, string]> = {
  inlineCalc: ['= 계산', "'=12*3' 처럼 쓰면 답을 제안"],
  hashTags: ['#태그', "본문에 '#여행' 을 쓰면 노트에 태그로 붙이기"],
  emoji: [':이모지', "':웃음' 처럼 쓰면 이모지 고르기"],
  floatToc: ['떠 있는 목차', '넓은 화면에서 본문 오른쪽에 제목 목차를 띄움'],
  fullWidth: ['노트 너비 넓게', '본문을 창 너비에 맞춰 넓게 (끄면 읽기 좋은 너비)'],
};
