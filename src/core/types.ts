/**
 * 데이터 모델 — 구현 명세 ① (EDAM Types.thrift) 기준.
 * - 스택은 별도 엔티티가 아니라 Notebook.stack 문자열이다.
 * - 휴지통은 Note.active=false + deleted 시각이다.
 * - 리마인더·출처(web.clip 등)는 NoteAttributes에 둔다.
 * - usn: 서버가 매긴 마지막 변경 번호(아직 올리지 않았으면 0). dirty: 로컬에서 바뀌어 올려야 함.
 */
import type { ResourceRef } from './files';
import type { TagColor } from './tagColors';
import type { DiaryInfo } from './diary';

export type Guid = string;
export type Timestamp = number; // 1970-01-01 UTC 기준 ms

export interface SyncFields {
  usn: number;
  dirty: boolean;
}

export interface Notebook extends SyncFields {
  guid: Guid;
  name: string;
  stack: string | null;
  isDefault: boolean;
  created: Timestamp;
  updated: Timestamp;
}

export interface NoteAttributes {
  subjectDate?: Timestamp;
  author?: string;
  source?: string; // web.clip, mail.smtp, mobile.*, enex.import …
  sourceURL?: string;
  sourceApplication?: string;
  reminderTime?: Timestamp;
  reminderOrder?: Timestamp;
  reminderDoneTime?: Timestamp;
  placeName?: string;
  conflictSourceNoteGuid?: Guid;
  lastEditedBy?: string;
  /** 편집 보호 — 실수로 고치지 않게 열 때 읽기 전용 (Evernote 'Edit protection') */
  editProtected?: boolean;
  /** 목록 맨 위에 고정한 때 (Evernote 'Pin to top') */
  pinned?: Timestamp;
}

export interface Note extends SyncFields {
  guid: Guid;
  notebookGuid: Guid;
  title: string;
  /** 에디터(Tiptap/ProseMirror) JSON 문서. ENML은 ENEX 가져오기·내보내기 때만 변환한다. */
  content: unknown;
  /** 검색·스니펫용 평문 */
  contentText: string;
  contentHash: string; // contentText 기준 MD5 (16진)
  contentLength: number;
  created: Timestamp;
  updated: Timestamp;
  deleted: Timestamp | null;
  active: boolean;
  tagGuids: Guid[];
  attributes: NoteAttributes;
  /** 체크리스트 상태 요약 — todo: 검색용 */
  hasTodo: boolean;
  hasCheckedTodo: boolean;
  hasUncheckedTodo: boolean;
  /** 체크리스트 진행 (예전 노트에는 없을 수 있음) */
  todoDone?: number;
  todoTotal?: number;
  /** 본문에 든 첨부 요약 (resource: 검색·내보내기용, 예전 노트에는 없을 수 있음). 파일 내용은 해시로 따로 저장한다. */
  resources?: ResourceRef[];
  /** 일기 항목이면 날짜·장소·날씨·동행 (core/diary.ts). 없으면 보통 노트 */
  diary?: DiaryInfo;
}

export interface Tag extends SyncFields {
  guid: Guid;
  name: string;
  parentGuid: Guid | null;
  /** 태그 색 이름 (core/tagColors.ts). 없으면 기본 */
  color?: TagColor | null;
}

export interface SavedSearch extends SyncFields {
  guid: Guid;
  name: string;
  query: string;
}

export type ShortcutKind = 'note' | 'notebook' | 'tag' | 'search' | 'stack';
export interface Shortcut {
  kind: ShortcutKind;
  id: string;
}

/** 반복 규칙: interval마다 (예: 2주마다 = weekly, 2) */
export interface Repeat {
  freq: 'daily' | 'weekly' | 'monthly' | 'yearly';
  interval: number;
}

export type Priority = 'low' | 'medium' | 'high';

/**
 * 작업(명세 00 '작업·리마인더·캘린더'): 체크박스와 달리 마감·알림·플래그를 갖는 별도 객체.
 * 노트에 속할 수 있고(noteGuid), 노트 없이 혼자 있을 수도 있다.
 */
export interface Task extends SyncFields {
  guid: Guid;
  title: string;
  description: string;
  noteGuid: Guid | null;
  /** 마감 시각. dueAllDay면 그날 0시(로컬)이고 시각은 보지 않는다 */
  due: Timestamp | null;
  dueAllDay: boolean;
  repeat: Repeat | null;
  /** 알림: 마감 몇 분 전 (0 = 정시). 최대 5개 */
  reminders: number[];
  /** 정해진 시각 알림 (Evernote 작업 창 Reminder: 1시간 뒤·4시간 뒤·직접). 마감과 따로. 예전 작업에는 없다 */
  remindAt?: Timestamp | null;
  flagged: boolean;
  priority: Priority | null;
  completed: Timestamp | null;
  /** 담당자 (이메일 + 표시 이름). 담당자는 서버에서 '나에게 맡겨진 작업'으로 보고 끝냄 표시를 한다 */
  assignee?: { email: string; name?: string } | null;
  /** 노트 안 순서 */
  order: number;
  created: Timestamp;
  updated: Timestamp;
}

/** 캘린더 일정. 종일 일정은 start = 첫날 0시, end = 마지막 날 다음 날 0시(로컬) */
export interface CalEvent extends SyncFields {
  guid: Guid;
  title: string;
  description: string;
  location: string;
  start: Timestamp;
  end: Timestamp;
  allDay: boolean;
  repeat: Repeat | null;
  reminders: number[];
  /** 연결한 노트 (회의 노트 등) */
  noteGuid: Guid | null;
  /** 구글·아웃룩 캘린더 연결에서 온(또는 보낸) 일정 — 서버가 채운다 */
  external?: { provider: 'google' | 'microsoft'; account: string };
  created: Timestamp;
  updated: Timestamp;
}

/**
 * 템플릿(명세 00 '정리 체계' 템플릿, ③ 사이드바 Templates): 새 노트의 제목·본문 틀.
 * 노트와 따로 동기화하고 노트북·태그·검색에는 들어가지 않는다.
 * 제목·본문의 {{날짜}}·{{요일}}·{{시각}}은 노트를 만들 때 그날 값으로 바뀐다.
 */
export interface NoteTemplate extends SyncFields {
  guid: Guid;
  /** 템플릿 이름 (목록에 보이는 이름) */
  name: string;
  /** 이 템플릿으로 만든 노트의 제목 */
  title: string;
  content: unknown;
  contentText: string;
  created: Timestamp;
  updated: Timestamp;
}

/**
 * 여러 기기에서 같이 쓰는 설정 한 묶음 (홈 위젯 배치, 스크래치 패드, 데일리 노트 설정).
 * key마다 guid가 정해져 있어 기기마다 따로 만들어도 같은 객체가 된다(PREF_GUIDS).
 */
export interface Pref extends SyncFields {
  guid: Guid;
  key: string;
  value: unknown;
  updated: Timestamp;
}

export type EntityKind = 'note' | 'notebook' | 'tag' | 'search' | 'task' | 'event' | 'template' | 'pref';
/** 동기화하는 모든 종류 (서버에 kinds로 알린다) */
export const ENTITY_KINDS: EntityKind[] = ['note', 'notebook', 'tag', 'search', 'task', 'event', 'template', 'pref'];
