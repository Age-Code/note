/** 붙여 넣은 HTML·ENEX에서 온 색을 그대로 style에 넣지 않도록 (#hex, rgb()만 받는다) */
export function safeColor(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  if (/^#[0-9a-f]{3,8}$/.test(s)) return s;
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\)$/.test(s)) return s.replace(/\s+/g, '');
  return null;
}

/** 글꼴 이름 목록 — 글자·숫자·공백·쉼표·따옴표·하이픈만 (style 주입 막기) */
export function safeFont(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/\s+/g, ' ');
  return s && s.length <= 120 && /^[\p{L}\p{N} ,"'-]+$/u.test(s) ? s : null;
}

/** 글자 크기 — 4~200px (pt는 px로 바꾼다) */
export function safeSize(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const m = /^(\d{1,3}(?:\.\d+)?)(px|pt)$/.exec(v.trim().toLowerCase());
  if (!m) return null;
  const px = Math.round(m[2] === 'pt' ? Number(m[1]) * 4 / 3 : Number(m[1]));
  return px >= 4 && px <= 200 ? `${px}px` : null;
}
