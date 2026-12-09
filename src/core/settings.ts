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
  };
  /** 바꾼 앱 단축키 (''는 끔) */
  keys?: Partial<Record<ShortcutId, string>>;
  /** 새 소식에서 마지막으로 본 판 */
  seenWhatsNew?: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  ai: { edit: true, search: true, ocr: true, dictation: true, organize: true, assistant: true },
  editor: { inlineCalc: true, hashTags: true, emoji: true, floatToc: false },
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
  assistant: ['AI 도우미', '노트를 보고 답하는 채팅'],
};
export const EDITOR_LABELS: Record<keyof AppSettings['editor'], [string, string]> = {
  inlineCalc: ['= 계산', "'=12*3' 처럼 쓰면 답을 제안"],
  hashTags: ['#태그', "본문에 '#여행' 을 쓰면 노트에 태그로 붙이기"],
  emoji: [':이모지', "':웃음' 처럼 쓰면 이모지 고르기"],
  floatToc: ['떠 있는 목차', '넓은 화면에서 본문 오른쪽에 제목 목차를 띄움'],
};
