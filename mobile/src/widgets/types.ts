/** 홈 화면 위젯 '최근 노트'에 넘기는 값 — 위젯은 따로 돌아서 앱 저장소를 못 읽으므로 앱이 이 값을 만들어 넘긴다 */
export interface RecentNotesProps {
  /** 최근 고친 노트 (최대 4개) */
  notes: { title: string; when: string }[];
  /** 전체 노트 수 */
  total: number;
}

export const EMPTY_WIDGET: RecentNotesProps = { notes: [], total: 0 };
