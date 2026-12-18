/**
 * 색 — 웹 앱(src/index.css)의 토큰과 같은 값 (웹을 실제 Evernote 실측 색으로 바꾼 뒤 다시 맞춤). 브랜드: 코랄 #F2673F, 청록 #2FA4B8.
 * 테마는 기기 설정을 따르고, 더보기 → 화면에서 밝게/어둡게로 고정할 수 있다.
 */
import { useColorScheme } from 'react-native';
import { getSetting, useVersion } from './store';

export const BRAND = { coral: '#F2673F', teal: '#2FA4B8' };

const dark = {
  scheme: 'dark' as const,
  app: '#262626',
  // 실물 다크 모드 캡처(보충 300~316) 픽셀값: 바탕 #141414, 캡슐·카드 #1a1a1a, 선 #2f2f2f
  panel: '#141414',
  editor: '#141414',
  surface: '#343332',
  line: '#2f2f2f',
  ink: '#f9f8f8',
  body: '#e6e6e6',
  ink2: '#b3b2b1',
  ink3: '#837f7e',
  accent: '#2fa4b8',
  primary: BRAND.coral,
  onPrimary: '#ffffff',
  link: '#3fb6ca',
  danger: '#ff6b5e',
  chip: '#343332',
  tabBar: '#1f1f1f',
  task: '#9b84ff',
  event: '#3dbb7a',
  /** 선택한 탭·옵션의 옅은 강조 바탕 (Evernote 실물: 연인디고 알약 → 우리 청록) */
  accentSoft: 'rgba(47,164,184,0.20)',
  /** 작업 진행 배지 바탕 */
  taskSoft: 'rgba(155,132,255,0.18)',
  /** 떠 있는 탭 캡슐·흰 원 버튼 */
  float: '#1a1a1a',
  /** 홈 작은 타일 */
  tile: '#1f1f1f',
  /** 스크래치 패드 메모지 */
  scratch: '#28251e',
  /** AI 버튼 (실물: 라이트 #141414 검은 원, 다크는 뒤집혀 흰 원 + 검은 ✦) */
  ai: '#ffffff',
  aiInk: '#141414',
  /** 선택한 탭 알약 (실물: 라이트 연인디고 → 우리 연청록, 다크는 조금 밝은 회색 #2c2c2c) */
  pill: '#2c2c2c',
  /** 내 위젯 사이 띠 (다크 실물은 검정) */
  band: '#000000',
  /** 캘린더 강조 (실물 주황) */
  calendar: '#ec7a4f',
};
const light: typeof dark = {
  scheme: 'light' as never,
  app: '#f6f5f4',
  panel: '#fdfcfc',
  editor: '#ffffff',
  surface: '#e7e6e5',
  line: '#dad9d8',
  ink: '#212121',
  body: '#212121',
  ink2: '#696564',
  ink3: '#9c9897',
  accent: '#1f8a9c',
  primary: BRAND.coral,
  onPrimary: '#ffffff',
  link: '#2386a0',
  danger: '#d93a2b',
  chip: '#eeedec',
  tabBar: '#f6f5f4',
  task: '#6f55e0',
  event: '#1f9a5c',
  accentSoft: '#e3f3f6',
  taskSoft: '#f1ecfc',
  float: '#ffffff',
  tile: '#f2f2f2',
  scratch: '#fef4bf',
  ai: '#141414',
  aiInk: '#ffffff',
  pill: '#e3f3f6',
  band: '#f2f2f2',
  calendar: '#e46a3c',
};
export type Theme = typeof dark;
export type ThemePref = 'system' | 'light' | 'dark';

export function useTheme(): Theme {
  useVersion();
  const sys = useColorScheme();
  const pref = getSetting<ThemePref>('theme') ?? 'system';
  const scheme = pref === 'system' ? (sys === 'dark' ? 'dark' : 'light') : pref;
  return scheme === 'dark' ? dark : light;
}
