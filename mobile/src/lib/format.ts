/** 날짜·개수 표시 (한국어) */
export function relDate(t: number, now = Date.now()): string {
  const d = new Date(t);
  const n = new Date(now);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(n) - day(d)) / 86_400_000);
  if (diff === 0) {
    const min = Math.floor((now - t) / 60_000);
    if (min < 1) return '방금';
    if (min < 60) return `${min}분 전`;
    return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  if (diff === 1) return '어제';
  if (diff < 7) return `${diff}일 전`;
  if (d.getFullYear() === n.getFullYear()) return `${d.getMonth() + 1}월 ${d.getDate()}일`;
  return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`;
}

export const countLabel = (n: number, unit = '노트') => `${unit} ${n.toLocaleString('ko-KR')}개`;

/** 노트 기록 버전 시각: 2026년 12월 8일 오후 03:20 */
export const versionWhen = (ms: number) => new Date(ms).toLocaleString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
