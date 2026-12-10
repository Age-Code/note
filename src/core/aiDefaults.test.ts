import { describe, expect, it } from 'vitest';
import { appSettings } from './settings';
import { FREE_NOTICE } from './ai';

describe('AI 기본값', () => {
  it('새 계정(설정 없음)은 AI 기능이 모두 꺼진 채로 시작한다', () => {
    expect(Object.values(appSettings(undefined).ai).every((v) => v === false)).toBe(true);
  });
  it('이미 켜 둔 기능은 그대로', () => {
    expect(appSettings({ ai: { edit: true } }).ai.edit).toBe(true);
    expect(appSettings({ ai: { edit: true } }).ai.search).toBe(false);
  });
  it('Gemini 무료 안내에 한도·Google 제품 개선·민감한 노트 경고가 들어 있다', () => {
    const all = FREE_NOTICE.join(' ');
    expect(all).toContain('한도');
    expect(all).toContain('Google 제품 개선');
    expect(all).toContain('민감한 노트');
    expect(all).toContain('서버 운영자');
  });
});
