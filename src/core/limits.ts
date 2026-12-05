/** 구현 명세 ① §4 한도와 검증 규칙 */
export const LIMITS = {
  NOTE_TITLE_MIN: 1,
  NOTE_TITLE_MAX: 255,
  NOTE_CONTENT_MAX: 5_242_880,
  NAME_MIN: 1,
  NAME_MAX: 100, // 노트북·스택·태그·저장 검색
  NOTE_TAGS_MAX: 100,
  NOTE_RESOURCES_MAX: 1_000,
  USER_TAGS_MAX: 100_000,
  USER_SAVED_SEARCHES_MAX: 100,
  SHORTCUTS_MAX: 250,
  SEARCH_QUERY_MAX: 1_024,
  /** 추정: 레거시 무료 상수 25 MB로 시작 */
  RESOURCE_SIZE_MAX: 25 * 1024 * 1024,
} as const;
