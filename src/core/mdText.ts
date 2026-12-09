/**
 * 작업 설명처럼 '글자만' 저장하는 칸에 쓰는 작은 마크다운 도구.
 * 서식 단추는 고른 글자를 **…** 같은 표시로 감싸고, 목록은 줄 앞에 '- ' / '1. '을 붙인다.
 * 저장 값은 그대로 글자라서 휴대폰·동기화·검색은 바뀌지 않는다.
 */
export interface TextEdit { value: string; start: number; end: number }

/** 고른 범위를 앞뒤 표시로 감싼다. 이미 감싸져 있으면 벗긴다 */
export function wrapSelection(e: TextEdit, before: string, after = before): TextEdit {
  const { value, start, end } = e;
  const sel = value.slice(start, end);
  if (value.slice(start - before.length, start) === before && value.slice(end, end + after.length) === after) {
    return { value: value.slice(0, start - before.length) + sel + value.slice(end + after.length), start: start - before.length, end: end - before.length };
  }
  if (sel.startsWith(before) && sel.endsWith(after) && sel.length >= before.length + after.length) {
    const inner = sel.slice(before.length, sel.length - after.length);
    return { value: value.slice(0, start) + inner + value.slice(end), start, end: start + inner.length };
  }
  return { value: value.slice(0, start) + before + sel + after + value.slice(end), start: start + before.length, end: end + before.length };
}

/** 고른 범위가 걸친 줄마다 앞에 목록 표시를 붙이거나(이미 다 붙어 있으면) 뗀다 */
export function toggleLines(e: TextEdit, kind: 'bullet' | 'number'): TextEdit {
  const { value, start, end } = e;
  const ls = value.lastIndexOf('\n', start - 1) + 1;
  let le = value.indexOf('\n', end);
  if (le < 0) le = value.length;
  const lines = value.slice(ls, le).split('\n');
  const re = kind === 'bullet' ? /^- / : /^\d+\. /;
  const all = lines.every((l) => re.test(l));
  const out = lines.map((l, i) => (all ? l.replace(re, '') : (kind === 'bullet' ? '- ' : `${i + 1}. `) + l.replace(/^(- |\d+\. )/, '')));
  const block = out.join('\n');
  return { value: value.slice(0, ls) + block + value.slice(le), start: ls, end: ls + block.length };
}

/** 고른 글자를 [글자](주소) 링크로 만든다 */
export function linkSelection(e: TextEdit, url: string): TextEdit {
  const { value, start, end } = e;
  const label = value.slice(start, end) || url;
  const md = `[${label}](${url})`;
  return { value: value.slice(0, start) + md + value.slice(end), start: start + 1, end: start + 1 + label.length };
}

/** 목록 한 줄 미리보기처럼 표시 없이 보여 줄 때 */
export function stripMd(s: string): string {
  return s
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|<u>|<\/u>)/g, '')
    .replace(/(^|[^*])\*(?!\s)([^*]+)\*/g, '$1$2')
    .replace(/^(- |\d+\. )/gm, '');
}
