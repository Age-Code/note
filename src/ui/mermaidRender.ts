/**
 * Mermaid 글 → SVG. 웹·데스크톱은 처음 쓸 때만 mermaid를 따로 불러온다(본 화면 묶음에 넣지 않음).
 * 휴대폰 편집기는 mobile/editor/mermaidRender.mobile.ts로 바뀐다(서버의 /vendor/mermaid.min.js를 받아 씀).
 */
import type { MermaidAPI } from './mermaidTypes';
import { MERMAID_CONFIG } from './mermaidTypes';

let loading: Promise<MermaidAPI> | null = null;
let seq = 0;

function load(): Promise<MermaidAPI> {
  return (loading ??= import('mermaid').then((m) => {
    const api = m.default as unknown as MermaidAPI;
    api.initialize(MERMAID_CONFIG);
    return api;
  }).catch((e) => {
    loading = null;
    throw e;
  }));
}

/** 그릴 수 없으면 오류(문법 오류 글 포함)를 던진다 */
export async function renderMermaid(code: string): Promise<string> {
  const api = await load();
  const { svg } = await api.render(`sn-mmd-${Date.now().toString(36)}-${seq++}`, code);
  return svg;
}

export const mermaidAvailable = () => true;

/** 휴대폰 편집기만 쓴다 (서버 주소). 웹에서는 하는 일 없음 */
export function setMermaidBase(_url: string | null) {}
