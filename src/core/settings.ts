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
    /** '/' 로 넣기 메뉴 */
    slash: boolean;
    /** '@' 로 사람 언급 */
    mention: boolean;
    /** 체크리스트에서 끝낸 항목에 취소선 */
    strikeDone: boolean;
    /** 글을 고르면 뜨는 서식 도구 숨기기 */
    hideBubble: boolean;
  };
  /** 노트 기본 글꼴·크기·형광펜 팔레트 (Evernote 설정 › 노트) */
  notes?: { font: string | null; size: number; highlight: 'both' | 'pastel' | 'bright'; /** 노트 기본 글자색 (null = 테마 색) */ color?: string | null; /** 제목 단계별 글꼴·크기·색 */ heads?: Partial<Record<'h1' | 'h2' | 'h3' | 'h4', { font?: string | null; size?: number; color?: string | null }>> };
  /** 작업: 마감일을 정하면 자동으로 달 알림(마감 몇 분 전, 최대 5개) */
  tasks?: { autoReminders: boolean; reminders: number[] };
  /** 일기: '몇 년 전 오늘' 알림 (아침 9시, 그런 일기가 있는 날만) */
  diary?: { memories: boolean };
  /** 바꾼 앱 단축키 (''는 끔) */
  keys?: Partial<Record<ShortcutId, string>>;
  /** 새 소식에서 마지막으로 본 판 */
  seenWhatsNew?: string;
  /** 사이드바에서 숨길 항목 (Evernote 설정 › 사이드바) */
  sidebar?: { hide: SidebarItem[]; /** 노트 수 보이기 (Evernote 기본 끔) */ counts?: boolean; /** 새 작업·새 일정 단추 (기본 켬) */ quick?: boolean };
  /** 저장한 AI 프롬프트 (AI 편집 창에 단추로) */
  prompts?: SavedPrompt[];
  /** AI가 기억할 것 (AI 비서에 늘 같이 보낸다) */
  aiMemory?: string[];
}

export type SidebarItem = 'shortcuts' | 'recent' | 'tasks' | 'files' | 'calendar' | 'diary' | 'templates' | 'tags' | 'shared' | 'searches' | 'spaces';
export const SIDEBAR_ITEMS: [SidebarItem, string][] = [
  ['shortcuts', '바로가기'], ['recent', '최근 노트'], ['tasks', '작업'], ['files', '파일'], ['calendar', '캘린더'], ['diary', '일기'], ['templates', '템플릿'],
  ['tags', '태그'], ['shared', '나와 공유됨'], ['searches', '저장된 검색'], ['spaces', '스페이스'],
];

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
  // 새 계정은 AI 기능이 모두 꺼진 채로 시작한다 (환경설정 → AI에서 켬)
  ai: { edit: false, search: false, ocr: false, dictation: false, organize: false, assistant: false },
  editor: { inlineCalc: true, hashTags: true, emoji: true, floatToc: false, fullWidth: false, slash: true, mention: true, strikeDone: true, hideBubble: false },
  notes: { font: null, size: 16, highlight: 'both' },
  tasks: { autoReminders: false, reminders: [0] },
  diary: { memories: false },
};

export function appSettings(v: unknown): AppSettings {
  const o = (v ?? {}) as Partial<AppSettings>;
  return {
    ...DEFAULT_SETTINGS, ...o,
    ai: { ...DEFAULT_SETTINGS.ai, ...(o.ai ?? {}) },
    editor: { ...DEFAULT_SETTINGS.editor, ...(o.editor ?? {}) },
    notes: { ...DEFAULT_SETTINGS.notes!, ...(o.notes ?? {}) },
    tasks: { ...DEFAULT_SETTINGS.tasks!, ...(o.tasks ?? {}) },
    diary: { ...DEFAULT_SETTINGS.diary!, ...(o.diary ?? {}) },
  };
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
  slash: ["'/' 로 넣기", "빈 줄에서 '/' 를 치면 넣을 것 목록"],
  mention: ["'@' 로 언급", "'@' 를 치면 공유한 사람을 언급"],
  strikeDone: ['끝낸 체크리스트에 취소선', '체크한 항목을 줄 그어 흐리게'],
  hideBubble: ['떠 있는 서식 도구 숨기기', '글을 골라도 작은 서식 도구를 띄우지 않음'],
};

/** 작업 기본 알림 고르기 (Evernote: 마감 시각·5분·10분·30분·1시간·1일·1주 전) */
export const TASK_REMINDER_CHOICES: [number, string][] = [[0, '마감 시각에'], [5, '5분 전'], [10, '10분 전'], [30, '30분 전'], [60, '1시간 전'], [1440, '1일 전'], [10080, '1주 전']];
