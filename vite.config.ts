import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';

/**
 * 휴대폰 편집기가 서버에서 받아 쓰는 도표 그리기(mermaid) 한 파일을 dist/vendor/에 둔다.
 * 웹 화면은 필요한 조각만 따로 불러오므로 이 파일을 쓰지 않는다. 데스크톱 앱 빌드에는 넣지 않는다.
 */
function mermaidVendor(): Plugin {
  return {
    name: 'note-mermaid-vendor',
    apply: 'build',
    generateBundle() {
      if (process.env.TAURI_ENV_PLATFORM) return;
      const file = createRequire(import.meta.url).resolve('mermaid/dist/mermaid.min.js');
      this.emitFile({ type: 'asset', fileName: 'vendor/mermaid.min.js', source: readFileSync(file) });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), mermaidVendor()],
  // npm run dev 중에는 /api 요청을 로컬 서버(server/, 기본 8000번)로 넘긴다
  // 데스크톱 개발 실행(npm run desktop)은 src-tauri/tauri.conf.json의 devUrl 5173번에 붙으므로 포트를 고정한다
  server: { proxy: { '/api': process.env.NOTE_API_PROXY ?? 'http://127.0.0.1:8000' }, strictPort: !!process.env.TAURI_ENV_PLATFORM },
  clearScreen: false,
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
