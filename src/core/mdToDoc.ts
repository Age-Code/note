/**
 * Markdown 글 → 편집기 문서. Journey 같은 다른 앱의 내보내기를 읽을 때 쓴다.
 * 흔히 쓰는 것만 옮긴다: 제목(#), 굵게·기울임·취소선·코드, 링크, 목록·체크리스트(들여쓰기로 겹침),
 * 인용, 코드 블록, 구분선. 줄마다 문단이 된다(일기 앱은 Enter 한 번을 새 문단으로 쓴다).
 * 모르는 문법은 글자 그대로 남는다. 링크는 http·https·mailto·tel만 링크로 만든다.
 */
import type { PMNode } from './enex';

type Mark = { type: string; attrs?: Record<string, unknown> };

const LINK_OK = /^(https?:|mailto:|tel:)/i;
/** 아주 깊게 겹친 목록·인용(망가진 파일)에서 스택이 넘치지 않게 */
const MAX_DEPTH = 16;

const textNode = (text: string, marks: Mark[]): PMNode => (marks.length ? { type: 'text', text, marks: marks.map((m) => ({ ...m })) } : { type: 'text', text });

const isSpace = (c: string | undefined) => c == null || /\s/.test(c);
const isWord = (c: string | undefined) => c != null && /[\p{L}\p{N}]/u.test(c);

/** 여는 기호 d에 맞는 닫는 기호 위치 (없으면 -1) */
function findClose(s: string, d: string, from: number): number {
  let j = s.indexOf(d, from);
  while (j >= 0) {
    // '***'처럼 긴 닫는 줄은 끝쪽 두 개를 닫는 기호로 (안쪽 '*'가 기울임을 닫게)
    if (d.length > 1) while (s[j + d.length] === d[0]) j++;
    const doubled = d.length === 1 && (s[j + 1] === d || s[j - 1] === d);
    const ok = !doubled && j > from && !isSpace(s[j - 1]) && (d[0] !== '_' || !isWord(s[j + d.length]));
    if (ok) return j;
    j = s.indexOf(d, j + (doubled ? 2 : 1));
  }
  return -1;
}

const DELIMS: [string, Mark][] = [
  ['**', { type: 'bold' }],
  ['__', { type: 'bold' }],
  ['~~', { type: 'strike' }],
  ['*', { type: 'italic' }],
  ['_', { type: 'italic' }],
];

// 제자리에서 맞춰 보는(sticky) 식. 글자 수 상한으로 '[[[[…' 같은 줄에서도 한 번에 멀리 훑지 않는다
const IMG_RE = /!\[([^\]\n]{0,500})\]\([^)\n]{0,2000}\)/y;
const LINK_RE = /\[([^\]\n]{1,500})\]\(\s*<?([^)\s>]{1,2000})>?(?:\s+"[^"\n]{0,300}")?\s*\)/y;
const ANGLE_RE = /<((?:https?:|mailto:)[^\s<>]{1,2000})>/iy;
const URL_RE = /https?:\/\/[^\s<>]{1,2000}/iy;
/** 한 줄이 이보다 길면 서식 없이 글자 그대로 (붙여 넣은 큰 덩어리) */
const MAX_LINE = 20_000;

export function mdInline(s: string, marks: Mark[] = [], depth = 0): PMNode[] {
  if (s.length > MAX_LINE) return s ? [textNode(s, marks)] : [];
  const out: PMNode[] = [];
  let buf = '';
  const flush = () => {
    if (buf) out.push(textNode(buf, marks));
    buf = '';
  };
  // 기호마다 '여기부터는 닫는 기호가 없다'를 기억한다. 닫히지 않는 '*'가 줄에 수만 개 있어도 제곱 시간이 걸리지 않게
  // (뒤로 갈수록 닫는 후보만 줄어드므로 한 번 없으면 그 뒤로도 없다)
  const noClose = new Map<string, number>();
  const close = (d: string, from: number) => {
    const known = noClose.get(d);
    if (known != null && from >= known) return -1;
    const j = d === '`' ? s.indexOf('`', from) : findClose(s, d, from);
    if (j < 0) noClose.set(d, Math.min(from, known ?? from));
    return j;
  };
  const at = (re: RegExp, k: number) => {
    re.lastIndex = k;
    return re.exec(s);
  };
  let i = 0;
  outer: while (i < s.length) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length && /[\\`*_~[\]()#>!+\-.|{}]/.test(s[i + 1])) {
      buf += s[i + 1];
      i += 2;
      continue;
    }
    if (c === '`') {
      const j = close('`', i + 1);
      if (j > i + 1) {
        flush();
        out.push(textNode(s.slice(i + 1, j), [...marks.filter((m) => m.type === 'link'), { type: 'code' }]));
        i = j + 1;
        continue;
      }
    }
    if (c === '!' && s[i + 1] === '[') {
      // 본문 속 그림(![](사진.jpg))은 Journey에선 사진 목록으로 따로 온다 → 설명 글만 남긴다
      const m = at(IMG_RE, i);
      if (m) {
        flush();
        if (m[1].trim()) out.push(textNode(m[1], marks));
        i += m[0].length;
        continue;
      }
    }
    if (c === '[') {
      const m = at(LINK_RE, i);
      if (m) {
        flush();
        const href = m[2];
        const inner = LINK_OK.test(href) && depth < MAX_DEPTH ? [...marks.filter((x) => x.type !== 'link'), { type: 'link', attrs: { href } }] : marks;
        out.push(...(depth < MAX_DEPTH ? mdInline(m[1], inner, depth + 1) : [textNode(m[1], marks)]));
        i += m[0].length;
        continue;
      }
    }
    if (c === '<') {
      const m = at(ANGLE_RE, i);
      if (m) {
        flush();
        out.push(textNode(m[1], [...marks.filter((x) => x.type !== 'link'), { type: 'link', attrs: { href: m[1] } }]));
        i += m[0].length;
        continue;
      }
    }
    if ((c === 'h' || c === 'H') && !marks.some((m) => m.type === 'link') && !isWord(s[i - 1])) {
      const m = at(URL_RE, i);
      if (m) {
        let url = m[0].replace(/[.,;:!?'"]+$/, '');
        // 괄호 안 주소 "(https://a.b)"의 닫는 괄호는 빼고, 주소 속 짝 맞는 괄호는 둔다
        while (url.endsWith(')') && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) url = url.slice(0, -1);
        flush();
        out.push(textNode(url, [...marks, { type: 'link', attrs: { href: url } }]));
        i += url.length;
        continue;
      }
    }
    if (depth < MAX_DEPTH) {
      for (const [d, mark] of DELIMS) {
        if (!s.startsWith(d, i) || isSpace(s[i + d.length])) continue;
        if (d[0] === '_' && isWord(s[i - 1])) continue; // snake_case 같은 낱말 속 밑줄
        const j = close(d, i + d.length);
        if (j < 0) continue;
        flush();
        const has = marks.some((m) => m.type === mark.type);
        out.push(...mdInline(s.slice(i + d.length, j), has ? marks : [...marks, mark], depth + 1));
        i = j + d.length;
        continue outer;
      }
    }
    buf += c;
    i++;
  }
  flush();
  return out;
}

function paragraph(lines: string[], depth: number): PMNode {
  const content: PMNode[] = [];
  lines.forEach((l, k) => {
    if (k) content.push({ type: 'hardBreak' });
    content.push(...mdInline(l, [], depth));
  });
  return content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
}

const indentOf = (l: string) => {
  let n = 0;
  for (const ch of l) {
    if (ch === ' ') n++;
    else if (ch === '\t') n += 4;
    else break;
  }
  return n;
};
const dedent = (l: string, n: number) => {
  let i = 0;
  let w = 0;
  while (i < l.length && w < n && (l[i] === ' ' || l[i] === '\t')) {
    w += l[i] === '\t' ? 4 : 1;
    i++;
  }
  return l.slice(i);
};

const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([\w+#.-]*)/;
const HEADING = /^\s{0,3}(#{1,6})(?:\s+(.*?))?\s*$/;
const HR = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?/;
// 순서 번호는 세 자리까지, 번호 뒤가 숫자면 목록이 아니다 ('2024. 12. 3.' 같은 날짜)
const ITEM = /^(\s*)([-*+]|(\d{1,3})[.)])(?:\s+(?!\d)(.*))?$/;
const TASK = /^\[([ xX])\](?:\s+|$)/;

function isBlockStart(l: string): boolean {
  return FENCE.test(l) || HEADING.test(l) || HR.test(l) || QUOTE.test(l) || ITEM.test(l);
}

function parseList(lines: string[], start: number, depth: number): [PMNode, number] {
  const first = ITEM.exec(lines[start])!;
  const base = indentOf(first[1]);
  const ordered = first[3] != null;
  const task = !ordered && TASK.test(first[4] ?? '');
  const items: PMNode[] = [];
  let i = start;
  while (i < lines.length) {
    const m = ITEM.exec(lines[i]);
    if (!m || indentOf(m[1]) !== base || (m[3] != null) !== ordered) break;
    if (!ordered && TASK.test(m[4] ?? '') !== task) break; // 체크리스트와 보통 목록이 바뀌면 새 목록
    let text = m[4] ?? '';
    let checked = false;
    if (task) {
      const t = TASK.exec(text);
      if (t) {
        checked = t[1] !== ' ';
        text = text.slice(t[0].length);
      }
    }
    const body: string[] = [text];
    i++;
    // 항목에 딸린 줄: 더 들여 쓴 줄(하위 목록·이어진 문단), 빈 줄 뒤에 더 들여 쓴 줄, 바로 이어진 보통 줄
    while (i < lines.length) {
      const l = lines[i];
      if (!l.trim()) {
        let k = i + 1;
        while (k < lines.length && !lines[k].trim()) k++;
        if (k < lines.length && indentOf(lines[k]) > base) {
          for (; i < k; i++) body.push('');
          continue;
        }
        break;
      }
      if (indentOf(l) > base) {
        body.push(l);
        i++;
        continue;
      }
      if (!isBlockStart(l) && body[body.length - 1].trim()) {
        body.push(l.trim()); // 게으른 이어 쓰기
        i++;
        continue;
      }
      break;
    }
    const childIndent = Math.min(...body.slice(1).filter((l) => l.trim()).map(indentOf), Infinity);
    const inner = [body[0], ...body.slice(1).map((l) => (Number.isFinite(childIndent) ? dedent(l, childIndent) : l))];
    let content = depth < MAX_DEPTH ? mdBlocks(inner, depth + 1) : [paragraph(inner.filter((l) => l.trim()), depth)];
    if (!content.length || content[0].type !== 'paragraph') content = [{ type: 'paragraph' }, ...content];
    items.push(task ? { type: 'taskItem', attrs: { checked }, content } : { type: 'listItem', content });
    // 항목 사이 빈 줄
    let k = i;
    while (k < lines.length && !lines[k].trim()) k++;
    if (k > i && k < lines.length) {
      const n = ITEM.exec(lines[k]);
      if (n && indentOf(n[1]) === base && (n[3] != null) === ordered && (ordered || TASK.test(n[4] ?? '') === task)) i = k;
    }
  }
  const startNum = ordered ? Number(first[3]) : 1;
  const node: PMNode = { type: task ? 'taskList' : ordered ? 'orderedList' : 'bulletList', content: items };
  if (ordered && startNum !== 1) node.attrs = { start: startNum };
  return [node, i];
}

export function mdBlocks(lines: string[], depth = 0): PMNode[] {
  const out: PMNode[] = [];
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) out.push(paragraph(para, depth));
    para = [];
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      flushPara();
      i++;
      continue;
    }
    const f = FENCE.exec(line);
    if (f) {
      flushPara();
      const code: string[] = [];
      i++;
      const close = (l: string) => {
        const t = l.trim();
        return t.length >= f[1].length && [...t].every((ch) => ch === f[1][0]);
      };
      while (i < lines.length && !close(lines[i])) code.push(lines[i++]);
      i++; // 닫는 줄
      const text = code.join('\n');
      const node: PMNode = { type: 'codeBlock' };
      if (f[2]) node.attrs = { language: f[2] };
      if (text) node.content = [{ type: 'text', text }];
      out.push(node);
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      flushPara();
      const text = (h[2] ?? '').replace(/\s+#+$/, '');
      const content = mdInline(text, [], depth);
      out.push(content.length ? { type: 'heading', attrs: { level: h[1].length }, content } : { type: 'heading', attrs: { level: h[1].length } });
      i++;
      continue;
    }
    if (HR.test(line)) {
      flushPara();
      out.push({ type: 'horizontalRule' });
      i++;
      continue;
    }
    if (QUOTE.test(line)) {
      flushPara();
      const q: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) q.push(lines[i++].replace(QUOTE, ''));
      const inner = depth < MAX_DEPTH ? mdBlocks(q, depth + 1) : [paragraph(q.filter((l) => l.trim()), depth)];
      out.push({ type: 'blockquote', content: inner.length ? inner : [{ type: 'paragraph' }] });
      continue;
    }
    if (ITEM.test(line)) {
      flushPara();
      const [node, next] = parseList(lines, i, depth);
      out.push(node);
      i = next;
      continue;
    }
    para.push(line.trim());
    flushPara();
    i++;
  }
  flushPara();
  return out;
}

/** Markdown 글 → 문서 */
export function markdownToDoc(md: string): PMNode {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  return { type: 'doc', content: mdBlocks(lines) };
}
