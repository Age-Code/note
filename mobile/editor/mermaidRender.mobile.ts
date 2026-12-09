/**
 * 휴대폰 편집기의 Mermaid 그리기. mermaid는 5MB가 넘어 편집기 HTML에 넣지 않고,
 * 연결한 서버가 내주는 /vendor/mermaid.min.js를 처음 쓸 때 받는다.
 * 서버가 없거나 닿지 않으면 그려 둔 그림(svg 속성)을 그대로 보여 주고, 고친 글은 다른 기기에서 그려진다.
 */
import type { MermaidAPI } from '../../src/ui/mermaidTypes';
import { MERMAID_CONFIG } from '../../src/ui/mermaidTypes';

declare global {
  interface Window {
    mermaid?: MermaidAPI;
  }
}

let base: string | null = null;
let loading: Promise<MermaidAPI> | null = null;
let seq = 0;

export function setMermaidBase(url: string | null) {
  base = url ? url.replace(/\/+$/, '') : null;
}

export const mermaidAvailable = () => !!base;

function load(): Promise<MermaidAPI> {
  if (!base) return Promise.reject(new Error('서버에 연결하면 도표를 그릴 수 있습니다.'));
  return (loading ??= new Promise<MermaidAPI>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = `${base}/vendor/mermaid.min.js`;
    s.onload = () => {
      if (!window.mermaid) return reject(new Error('도표 그리기를 불러오지 못했습니다.'));
      window.mermaid.initialize(MERMAID_CONFIG);
      resolve(window.mermaid);
    };
    s.onerror = () => reject(new Error('도표 그리기를 서버에서 받지 못했습니다.'));
    document.head.append(s);
  }).catch((e) => {
    loading = null;
    throw e;
  }));
}

export async function renderMermaid(code: string): Promise<string> {
  const api = await load();
  const { svg } = await api.render(`sn-mmd-${Date.now().toString(36)}-${seq++}`, code);
  return svg;
}
