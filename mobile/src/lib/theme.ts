/**
 * 색 — 웹 앱(src/index.css)의 토큰과 같은 값. 브랜드: 코랄 #F2673F, 청록 #2FA4B8.
 * 테마는 기기 설정을 따르고, 더보기 → 화면에서 밝게/어둡게로 고정할 수 있다.
 */
import { useColorScheme } from 'react-native';
import { getSetting, useVersion } from './store';

export const BRAND = { coral: '#F2673F', teal: '#2FA4B8' };

const dark = {
  scheme: 'dark' as const,
  app: '#1a1a1a',
  panel: '#262626',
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
};
const light: typeof dark = {
  scheme: 'light' as never,
  app: '#f4f4f4',
  panel: '#ffffff',
  editor: '#ffffff',
  surface: '#ececec',
  line: '#e3e3e3',
  ink: '#262626',
  body: '#262626',
  ink2: '#737373',
  ink3: '#a6a6a6',
  accent: '#1f8a9c',
  primary: BRAND.coral,
  onPrimary: '#ffffff',
  link: '#2386a0',
  danger: '#d93a2b',
  chip: '#f0f0f0',
  tabBar: '#f8f8f8',
  task: '#6f55e0',
  event: '#1f9a5c',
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
