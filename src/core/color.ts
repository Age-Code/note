/** 붙여 넣은 HTML·ENEX에서 온 색을 그대로 style에 넣지 않도록 (#hex, rgb()만 받는다) */
export function safeColor(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  if (/^#[0-9a-f]{3,8}$/.test(s)) return s;
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\)$/.test(s)) return s.replace(/\s+/g, '');
  return null;
}
