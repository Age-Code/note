// 확장 빌드: clipper/dist 에 manifest·팝업·배경·content script를 만든다.
// content script와 팝업은 한 파일(IIFE), 배경은 ES 모듈 서비스 워커. 공용 코드는 ../src/core 를 그대로 묶는다.
// 받기: GitHub Releases clipper-latest/note-clipper.zip (.github/workflows/clipper.yml). 직접 빌드: 저장소 루트에서 npm run clipper  →  크롬 확장 관리(chrome://extensions) → 개발자 모드 → '압축해제된 확장 프로그램을 로드' → clipper/dist
import { build } from 'vite';
import { cp, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'dist');
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const entries = [
  { entry: 'src/background.ts', file: 'background.js', format: 'es' },
  { entry: 'src/content.ts', file: 'content.js', format: 'iife' },
  { entry: 'src/popup.ts', file: 'popup.js', format: 'iife' },
];
for (const e of entries) {
  await build({
    configFile: false,
    root: here,
    logLevel: 'warn',
    build: {
      outDir: out,
      emptyOutDir: false,
      target: 'chrome116',
      minify: false,
      sourcemap: false,
      lib: { entry: join(here, e.entry), formats: [e.format], name: 'noteClip', fileName: () => e.file },
    },
  });
}
for (const f of ['manifest.json', 'popup.html', 'popup.css', 'icons']) await cp(join(here, f), join(out, f), { recursive: true });
console.log(`확장을 만들었습니다: ${out}`);
