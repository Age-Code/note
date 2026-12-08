import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // npm run dev 중에는 /api 요청을 로컬 서버(server/, 기본 8000번)로 넘긴다
  // 데스크톱 개발 실행(npm run desktop)은 src-tauri/tauri.conf.json의 devUrl 5173번에 붙으므로 포트를 고정한다
  server: { proxy: { '/api': process.env.NOTE_API_PROXY ?? 'http://127.0.0.1:8000' }, strictPort: !!process.env.TAURI_ENV_PLATFORM },
  clearScreen: false,
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
