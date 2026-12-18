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
  panel: '#1a1a1a',
  editor: '#141414',
  surface: '#343332',
  line: '#41403f',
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
  float: '#2a2a2a',
  /** 홈 작은 타일 */
  tile: '#2e2e2e',
  /** 스크래치 패드 메모지 */
  scratch: '#3d3826',
  /** AI 버튼 (실물 #141414) — 어두운 화면에서는 한 단계 밝게 */
  ai: '#3a3a3a',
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
