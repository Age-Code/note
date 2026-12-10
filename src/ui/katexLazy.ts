/**
 * 수식(KaTeX, 약 240KB)을 첫 화면 묶음에서 빼기 위한 대역. vite.config.ts가 Tiptap 수식 확장의 `import katex`만 이 파일로 돌린다.
 * 처음 그릴 때는 수식 글자를 그대로 보여 주고, KaTeX를 받아 오면 그 자리에 다시 그린다.
 */
import type katexType from 'katex';

type Katex = typeof katexType;
let real: Katex | null = null;
let loading: Promise<Katex> | null = null;
/** 마지막으로 그리라고 한 수식 (받아 오는 사이 바뀌었으면 옛 것을 그리지 않게) */
const latest = new WeakMap<HTMLElement, string>();

export const loadKatex = (): Promise<Katex> => (loading ??= import('katex').then((m) => (real = m.default)));

const render: Katex['render'] = (tex, el, opts) => {
  if (real) return real.render(tex, el, opts);
  latest.set(el, tex);
  el.textContent = tex;
  void loadKatex().then(
    (k) => {
      if (latest.get(el) !== tex) return;
      latest.delete(el);
      try {
        el.textContent = '';
        k.render(tex, el, opts);
      } catch {
        el.textContent = tex;
      }
    },
    () => undefined,
  );
};

export default { render } as unknown as Katex;
