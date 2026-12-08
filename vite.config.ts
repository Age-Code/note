import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // npm run dev 중에는 /api 요청을 로컬 서버(server/, 기본 8000번)로 넘긴다
  server: { proxy: { '/api': process.env.NOTE_API_PROXY ?? 'http://127.0.0.1:8000' } },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
