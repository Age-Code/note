/** 웹 미리보기 등 위젯이 없는 곳: 아무것도 하지 않는다 (실제 위젯은 RecentNotes.ios/android.tsx) */
import type { RecentNotesProps } from './types';

const RecentNotes = { updateSnapshot(_: RecentNotesProps) {} };
export default RecentNotes;
