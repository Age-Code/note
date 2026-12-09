/** '오늘', '내일', '모레', '다음 주 금요일', '금요일', '3일 뒤', '12/25', '2026-12-25' 같은 말을 날짜로 */
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];

export function parseDateWord(text: string, now = new Date()): Date | null {
  const s = text.trim().replace(/\s+/g, ' ').toLowerCase();
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const add = (n: number) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + n);
  if (!s) return null;
  if (s === '오늘' || s === 'today') return base;
  if (s === '내일' || s === 'tomorrow') return add(1);
  if (s === '모레') return add(2);
  if (s === '어제' || s === 'yesterday') return add(-1);
  let m = /^(\d{1,3})\s*(일|주)\s*(뒤|후)$/.exec(s);
  if (m) return add(Number(m[1]) * (m[2] === '주' ? 7 : 1));
  m = /^(다음\s?주|이번\s?주)?\s*([일월화수목금토])요일$/.exec(s);
  if (m) {
    const want = DAYS.indexOf(m[2]);
    const cur = base.getDay();
    if (m[1]?.startsWith('다음')) {
      // 다음 주(월요일 시작)의 그 요일
      const monNext = add(((8 - cur) % 7) || 7);
      return new Date(monNext.getFullYear(), monNext.getMonth(), monNext.getDate() + ((want + 6) % 7));
    }
    if (m[1]?.startsWith('이번')) {
      const mon = add(-((cur + 6) % 7));
      return new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + ((want + 6) % 7));
    }
    return add(((want - cur + 7) % 7) || 7);
  }
  m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/.exec(s);
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[/.](\d{1,2})$/.exec(s) ?? /^(\d{1,2})월\s?(\d{1,2})일$/.exec(s);
  if (m) {
    const d = valid(base.getFullYear(), Number(m[1]), Number(m[2]));
    return d && d < add(-180) ? valid(base.getFullYear() + 1, Number(m[1]), Number(m[2])) : d;
  }
  return null;
}

function valid(y: number, mo: number, d: number): Date | null {
  const x = new Date(y, mo - 1, d);
  return x.getFullYear() === y && x.getMonth() === mo - 1 && x.getDate() === d ? x : null;
}

/** 본문에 넣는 날짜 글: 2026년 12월 10일 (목) — 올해면 연도를 뺀다 */
export function dateLabel(d: Date, now = new Date()): string {
  const y = d.getFullYear() === now.getFullYear() ? '' : `${d.getFullYear()}년 `;
  return `${y}${d.getMonth() + 1}월 ${d.getDate()}일 (${DAYS[d.getDay()]})`;
}
