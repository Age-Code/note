// 모바일 앱의 노트 편집기(WebView 안 페이지). 웹 앱과 같은 Tiptap 확장·첨부 노드·CSS를 쓴다.
// npm run editor (mobile/) → 저장소 루트의 의존성으로 빌드해 한 HTML로 묶고 src/editor/editorHtml.ts 를 만든다.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export default defineConfig({
  root: dirname(fileURLToPath(import.meta.url)),
  base: './',
  plugins: [react(), tailwindcss()],
  // mobile/node_modules의 React(앱용)가 아니라 저장소 루트의 것 하나만 쓴다 (둘이면 훅이 깨짐)
  resolve: {
    alias: [
      // PDF 위에 그리기(pdfjs·pdf-lib)는 빼서 편집기 HTML을 가볍게
      { find: /^\.\/annotate\/annotatePdf$/, replacement: resolve(repo, 'src/ui/annotate/annotatePdf.stub.ts') },
      // 도표 그리기(mermaid, 5MB+)는 넣지 않고 서버에서 받아 쓴다
      { find: /^\.\/mermaidRender$/, replacement: resolve(repo, 'mobile/editor/mermaidRender.mobile.ts') },
      { find: /^\.\.\/\.\.\/src\/ui\/mermaidRender$/, replacement: resolve(repo, 'mobile/editor/mermaidRender.mobile.ts') },
      // HEIC 변환기(heic2any, 1MB+)는 빼고
      { find: /^\.\/heic$/, replacement: resolve(repo, 'mobile/editor/heic.mobile.ts') },
      { find: /^react$/, replacement: resolve(repo, 'node_modules/react') },
      { find: /^react\/(.*)$/, replacement: resolve(repo, 'node_modules/react') + '/$1' },
      { find: /^react-dom$/, replacement: resolve(repo, 'node_modules/react-dom') },
      { find: /^react-dom\/(.*)$/, replacement: resolve(repo, 'node_modules/react-dom') + '/$1' },
    ],
    dedupe: ['react', 'react-dom'],
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    modulePreload: false,
    chunkSizeWarningLimit: 2000,
    rolldownOptions: { output: { codeSplitting: false } },
  },
});
