/**
 * 노트 속 인라인 계산 (= 뒤에 식을 쓰면 답을 제안). eval 없이 직접 푼다.
 * 지원: + - * / % ^ (거듭제곱), × ÷, 괄호, 소수, 천 단위 쉼표(1,000), 단항 -, 백분율 n%(뒤에 수가 없을 때).
 */

type Tok = { t: 'num'; v: number } | { t: 'op'; v: string } | { t: '(' } | { t: ')' };

function tokenize(src: string): Tok[] | null {
  const s = src.replace(/×/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/\s+/g, '');
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    const m = /^(\d{1,3}(,\d{3})+|\d+)(\.\d+)?|^\.\d+/.exec(s.slice(i));
    if (m) {
      out.push({ t: 'num', v: Number(m[0].replace(/,/g, '')) });
      i += m[0].length;
    } else if ('+-*/%^'.includes(c)) {
      out.push({ t: 'op', v: c });
      i++;
    } else if (c === '(') { out.push({ t: '(' }); i++; }
    else if (c === ')') { out.push({ t: ')' }); i++; }
    else return null;
  }
  return out;
}

/** 식을 풀어 답을 돌려준다. 식이 아니거나 숫자 하나뿐이면 null */
export function calculate(src: string): number | null {
  if (src.length > 120) return null;
  const parsed = tokenize(src);
  if (!parsed || parsed.length < 2) return null;
  const toks: Tok[] = parsed;
  if (!toks.some((x) => x.t === 'op')) return null;
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => { const x = peek(); return x && x.t === 'op' && x.v === v; };

  function primary(): number {
    const x = peek();
    if (!x) throw new Error('end');
    if (x.t === 'op' && (x.v === '-' || x.v === '+')) { p++; const v = power(); return x.v === '-' ? -v : v; }
    if (x.t === '(') { p++; const v = expr(); if (peek()?.t !== ')') throw new Error(')'); p++; return postfix(v); }
    if (x.t === 'num') { p++; return postfix(x.v); }
    throw new Error('bad');
  }
  // 50% → 0.5 (뒤에 수나 '(' 가 오지 않을 때만, 그 밖은 나머지 연산)
  function postfix(v: number): number {
    if (isOp('%')) {
      const n = toks[p + 1];
      if (!n || n.t === ')' || (n.t === 'op' && n.v !== '-' && n.v !== '(')) { p++; return v / 100; }
    }
    return v;
  }
  function power(): number {
    const b = primary();
    if (isOp('^')) { p++; return b ** power(); }
    return b;
  }
  function term(): number {
    let v = power();
    while (isOp('*') || isOp('/') || isOp('%')) {
      const op = (peek() as { v: string }).v;
      p++;
      const r = power();
      v = op === '*' ? v * r : op === '/' ? v / r : v % r;
    }
    return v;
  }
  function expr(): number {
    let v = term();
    while (isOp('+') || isOp('-')) {
      const op = (peek() as { v: string }).v;
      p++;
      const r = term();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }
  try {
    const v = expr();
    if (p !== toks.length || !Number.isFinite(v)) return null;
    return v;
  } catch {
    return null;
  }
}

/** 보기 좋게: 소수 10자리까지, 큰 수는 천 단위 쉼표 */
export function formatResult(v: number): string {
  const r = Math.round(v * 1e10) / 1e10;
  const [i, f] = String(Math.abs(r)).split('.');
  if (i.includes('e')) return String(r);
  return `${r < 0 ? '-' : ''}${i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${f ? `.${f}` : ''}`;
}
