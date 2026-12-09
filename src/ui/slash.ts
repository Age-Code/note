import type { Editor } from '@tiptap/react';
import { insertMath, insertToggle } from './editorKit';

export interface SlashItem {
  id: string;
  label: string;
  section: string;
  keywords: string;
  run(e: Editor, ctx: SlashContext): void;
}

export interface SlashContext {
  /** 파일 고르기 창 (accept: 'image/*' 등) */
  pickFiles(accept?: string): void;
  /** 노트에 작업 추가 (작업 입력 칸을 연다) */
  addTask?(): void;
  /** 이 노트에 연결된 새 일정 */
  addEvent?(): void;
  /** 수식 넣기 (block: 수식 블록) */
  math?(block: boolean): void;
  /** 빈 스케치 넣고 그리기 창 열기 */
  sketch?(): void;
  /** 주소를 물어 링크 카드 넣기 */
  linkCard?(): void;
  /** 새 노트를 만들고 여기에 그 노트 링크 넣기 */
  newLinkedNote?(): void;
  /** 날짜를 골라 넣기 */
  dateMention?(): void;
  /** 링크 넣기·고치기 */
  link?(): void;
  /** 음성 메모 녹음 */
  record?(): void;
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;
};
const nowTime = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** 슬래시 메뉴 — 명세 ④ 섹션 구성을 따르되 1단계에서 되는 것만 */
export const SLASH_SECTIONS = ['기본', '글 스타일', '목록', '미디어', '고급', '도구'] as const;

/** 넣기 메뉴 = 슬래시 메뉴 (Evernote 'Insert ▾'와 '/' 메뉴의 여섯 묶음과 같은 순서) */
export const SLASH_ITEMS: SlashItem[] = [
  // 기본
  { id: 'task', section: '기본', label: '새 작업', keywords: 'task todo reminder due 작업 할일 마감 알림', run: (e, c) => { e.chain().focus().run(); c.addTask?.(); } },
  { id: 'event', section: '기본', label: '일정', keywords: 'event calendar meeting 일정 캘린더 회의', run: (e, c) => { e.chain().focus().run(); c.addEvent?.(); } },
  { id: 'newlinked', section: '기본', label: '새 연결 노트', keywords: 'new linked note 새 연결 노트 하위', run: (_e, c) => c.newLinkedNote?.() },
  { id: 'notelink', section: '기본', label: '노트 링크', keywords: 'note link backlink wiki 노트 링크 연결 [[', run: (e) => e.chain().focus().insertContent('[[').run() },
  { id: 'mention', section: '기본', label: '사람 언급', keywords: 'mention person 멘션 언급 사람 @', run: (e) => e.chain().focus().insertContent('@').run() },
  { id: 'inlinetag', section: '기본', label: '인라인 태그', keywords: 'inline tag hashtag 태그 #', run: (e) => e.chain().focus().insertContent(' #').run() },
  { id: 'datemention', section: '기본', label: '날짜 언급', keywords: 'mention date today tomorrow 날짜 언급 오늘 내일 @', run: (_e, c) => c.dateMention?.() },
  { id: 'link', section: '기본', label: '링크', keywords: 'link url href 링크 주소', run: (_e, c) => c.link?.() },
  { id: 'toc', section: '기본', label: '목차', keywords: 'toc table of contents outline 목차 차례', run: (e) => e.chain().focus().insertToc().run() },
  { id: 'table', section: '기본', label: '표', keywords: 'table grid 표 테이블', run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { id: 'hr', section: '기본', label: '구분선', keywords: 'divider hr line 선', run: (e) => e.chain().focus().setHorizontalRule().run() },
  { id: 'pagebreak', section: '기본', label: '페이지 나누기', keywords: 'page break print 페이지 나누기 인쇄', run: (e) => e.chain().focus().setPageBreak().run() },
  { id: 'quote', section: '기본', label: '인용', keywords: 'quote 인용', run: (e) => e.chain().focus().toggleBlockquote().run() },
  { id: 'callout', section: '기본', label: '콜아웃', keywords: 'callout note info tip warning 콜아웃 강조 상자 알림 주의', run: (e) => e.chain().focus().toggleCallout().run() },
  { id: 'toggle', section: '기본', label: '토글', keywords: 'toggle details collapse fold 토글 접기 펼치기', run: (e) => void insertToggle(e) },
  // 글 스타일
  { id: 'h1', section: '글 스타일', label: '큰 제목', keywords: 'h1 heading large 제목', run: (e) => e.chain().focus().toggleHeading({ level: 1 }).run() },
  { id: 'h2', section: '글 스타일', label: '중간 제목', keywords: 'h2 heading medium 제목', run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run() },
  { id: 'h3', section: '글 스타일', label: '작은 제목', keywords: 'h3 heading small 제목', run: (e) => e.chain().focus().toggleHeading({ level: 3 }).run() },
  { id: 'h4', section: '글 스타일', label: '아주 작은 제목', keywords: 'h4 heading extra small 제목', run: (e) => e.chain().focus().toggleHeading({ level: 4 }).run() },
  { id: 'p', section: '글 스타일', label: '본문', keywords: 'normal text paragraph 본문', run: (e) => e.chain().focus().setParagraph().run() },
  // 목록
  { id: 'ul', section: '목록', label: '글머리 목록', keywords: 'bullet list ul 목록', run: (e) => e.chain().focus().toggleBulletList().run() },
  { id: 'check', section: '목록', label: '체크리스트', keywords: 'checklist checkbox todo 할일 체크', run: (e) => e.chain().focus().toggleTaskList().run() },
  { id: 'ol', section: '목록', label: '번호 목록', keywords: 'numbered list ol 번호', run: (e) => e.chain().focus().toggleOrderedList().run() },
  // 미디어
  { id: 'image', section: '미디어', label: '이미지', keywords: 'image picture photo 이미지 사진 그림', run: (_e, c) => c.pickFiles('image/*') },
  { id: 'file', section: '미디어', label: '파일', keywords: 'file attachment pdf 파일 첨부', run: (_e, c) => c.pickFiles() },
  { id: 'record', section: '미디어', label: '음성 메모', keywords: 'voice record audio memo 녹음 음성', run: (_e, c) => c.record?.() },
  { id: 'sketch', section: '미디어', label: '스케치', keywords: 'sketch draw drawing pen ink 스케치 그리기 손그림 펜', run: (_e, c) => c.sketch?.() },
  { id: 'linkcard', section: '미디어', label: '링크 카드', keywords: 'link card preview bookmark url 링크 카드 미리보기 북마크', run: (_e, c) => c.linkCard?.() },
  // 고급
  { id: 'code', section: '고급', label: '코드 블록', keywords: 'code block 코드', run: (e) => e.chain().focus().toggleCodeBlock().run() },
  { id: 'inlinecode', section: '고급', label: '인라인 코드', keywords: 'inline code 코드', run: (e) => e.chain().focus().toggleCode().run() },
  { id: 'math', section: '고급', label: '수식', keywords: 'math latex equation formula katex 수식 공식', run: (e, c) => (c.math ? c.math(false) : void insertMath(e, false)) },
  { id: 'mathblock', section: '고급', label: '수식 블록', keywords: 'math block latex equation display 수식 블록 공식', run: (e, c) => (c.math ? c.math(true) : void insertMath(e, true)) },
  { id: 'diagram', section: '고급', label: '도표 (Mermaid)', keywords: 'mermaid diagram flowchart chart sequence gantt mindmap 도표 다이어그램 흐름도', run: (e) => e.chain().focus().insertMermaid().run() },
  // 도구
  { id: 'date', section: '도구', label: '현재 날짜', keywords: 'date today 날짜 오늘', run: (e) => e.chain().focus().insertContent(today()).run() },
  { id: 'time', section: '도구', label: '현재 시각', keywords: 'time now 시각 시간', run: (e) => e.chain().focus().insertContent(nowTime()).run() },
];

export function filterSlash(q: string): SlashItem[] {
  const s = q.trim().toLowerCase();
  if (!s) return SLASH_ITEMS;
  return SLASH_ITEMS.filter((i) => i.label.toLowerCase().includes(s) || i.keywords.toLowerCase().includes(s));
}

/** 커서가 '/검색어' 로만 된 문단 끝에 있으면 검색어를 돌려준다 */
export function slashQuery(e: Editor): { query: string; from: number; to: number } | null {
  const { $from, empty } = e.state.selection;
  if (!empty || $from.parent.type.name !== 'paragraph') return null;
  const text = $from.parent.textContent;
  if (!text.startsWith('/') || $from.parentOffset !== text.length || text.length > 24) return null;
  return { query: text.slice(1), from: $from.start(), to: $from.pos };
}
