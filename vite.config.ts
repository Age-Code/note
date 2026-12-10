import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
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

/**
 * 서버(라즈베리파이)가 내려줄 때 미리 압축해 둔 .br·.gz를 함께 만든다. 서버는 브라우저가 받을 수 있으면 이 파일을 그대로 보낸다
 * (요청마다 압축하지 않아 CPU를 안 쓰고, 집 인터넷 업로드도 1/4로 준다). 데스크톱 앱 빌드에는 필요 없어 만들지 않는다.
 */
function precompress(): Plugin {
  let outDir = 'dist';
  return {
    name: 'note-precompress',
    apply: 'build',
    configResolved(c) { outDir = c.build.outDir; },
    async closeBundle() {
      if (process.env.TAURI_ENV_PLATFORM || process.env.VITEST) return;
      const { readdirSync, readFileSync: read, statSync, writeFileSync } = await import('node:fs');
      const { join } = await import('node:path');
      const zlib = await import('node:zlib');
      const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
      for (const f of walk(outDir)) {
        if (!/\.(js|mjs|css|html|svg|json|txt|ttf)$/.test(f)) continue;
        const buf = read(f);
        if (buf.length < 1024) continue;
        writeFileSync(`${f}.br`, zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } }));
        writeFileSync(`${f}.gz`, zlib.gzipSync(buf, { level: 9 }));
      }
    },
  };
}

/**
 * 브라우저 '앱 설치'(PWA)용 서비스 워커(src/pwa/sw.js)를 dist/sw.js로 낸다. 이번 빌드의 판 번호와
 * 첫 화면에 필요한 파일(오프라인 시작용 미리 받기)·전체 해시 파일 목록(옛 캐시 정리용)을 넣는다.
 * 데스크톱 앱(Tauri)은 자기 창에서 파일을 바로 읽으므로 만들지 않는다 (src/pwa/register.ts도 데스크톱에선 등록하지 않음).
 */
function pwaServiceWorker(): Plugin {
  return {
    name: 'note-pwa-sw',
    apply: 'build',
    generateBundle(_opts, bundle) {
      if (process.env.TAURI_ENV_PLATFORM) return;
      const entry = new Set<string>();
      const visit = (name: string) => {
        const c = bundle[name];
        if (!c || entry.has(name)) return;
        entry.add(name);
        if (c.type !== 'chunk') return;
        c.imports.forEach(visit);
        c.viteMetadata?.importedCss.forEach((f) => entry.add(f));
      };
      for (const [name, c] of Object.entries(bundle)) if (c.type === 'chunk' && c.isEntry) visit(name);
      const assets = Object.keys(bundle).filter((f) => f.startsWith('assets/')).sort();
      const pub = ['/index.html', '/manifest.webmanifest', '/logo.svg', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-192.png', '/icons/maskable-512.png', '/icons/apple-touch-icon.png'];
      const template = readFileSync(fileURLToPath(new URL('./src/pwa/sw.js', import.meta.url)), 'utf8');
      const version = createHash('sha256').update(assets.join('\n')).update(template).digest('hex').slice(0, 12);
      const build = { version, precache: [...pub, ...[...entry].filter((f) => f.startsWith('assets/')).sort().map((f) => `/${f}`)], assets: assets.map((f) => `/${f}`) };
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: `self.__NOTE_SW__ = ${JSON.stringify(build)};\n${template}` });
    },
  };
}

/** Tiptap 수식 확장이 가져오는 KaTeX를 필요할 때 받는 대역(src/ui/katexLazy.ts)으로 바꾼다 — 첫 화면 묶음 -240KB */
function lazyKatex(): Plugin {
  const shim = fileURLToPath(new URL('./src/ui/katexLazy.ts', import.meta.url));
  return {
    name: 'note-lazy-katex',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === 'katex' && importer && importer.includes('@tiptap/extension-mathematics')) return shim;
      return null;
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), mermaidVendor(), precompress(), lazyKatex(), pwaServiceWorker()],
  // npm run dev 중에는 /api 요청을 로컬 서버(server/, 기본 8000번)로 넘긴다
  // 데스크톱 개발 실행(npm run desktop)은 src-tauri/tauri.conf.json의 devUrl 5173번에 붙으므로 포트를 고정한다
  server: { proxy: { '/api': process.env.NOTE_API_PROXY ?? 'http://127.0.0.1:8000' }, strictPort: !!process.env.TAURI_ENV_PLATFORM },
  clearScreen: false,
  build: {
    rolldownOptions: {
      output: {
        // 자주 바뀌지 않는 라이브러리는 따로 묶는다: 앱을 고쳐 다시 배포해도(Pi 자동 업데이트) 브라우저가 이 묶음은 캐시를 그대로 쓴다
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'editor', test: /node_modules[\\/](@tiptap|prosemirror-[a-z]+|linkifyjs|@floating-ui|orderedmap|rope-sequence|w3c-keyname|fast-equals)[\\/]/ },
            { name: 'dexie', test: /node_modules[\\/](dexie|dexie-react-hooks)[\\/]/ },
          ],
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
