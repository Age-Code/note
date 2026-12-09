/** 웹·휴대폰 Mermaid 그리기가 같이 쓰는 설정 */
export interface MermaidAPI {
  initialize(config: Record<string, unknown>): void;
  render(id: string, code: string): Promise<{ svg: string }>;
}

/**
 * strict: 글 속 HTML·클릭 동작을 막는다. htmlLabels를 끄면 글자가 SVG <text>로만 그려져
 * <img>로 보여 줄 때(스크립트·외부 글꼴 없이)도 그대로 나온다.
 */
export const MERMAID_CONFIG: Record<string, unknown> = {
  startOnLoad: false,
  securityLevel: 'strict',
  theme: 'neutral',
  htmlLabels: false,
  flowchart: { htmlLabels: false },
  fontFamily: 'system-ui, -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif',
};
