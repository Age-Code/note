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
