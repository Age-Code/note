// 공유받은 주소에서 본문을 뽑는 스크립트(inject.ts)를 한 파일로 묶어 앱이 import 할 TS 문자열로 저장한다.
// 사용: cd mobile && npm run clip  (루트 node_modules의 vite·@mozilla/readability 사용)
import { build } from 'vite';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'dist');
rmSync(out, { recursive: true, force: true });
await build({
  configFile: false,
  root: here,
  logLevel: 'warn',
  build: {
    outDir: out,
    emptyOutDir: true,
    target: 'es2019',
    minify: true,
    sourcemap: false,
    lib: { entry: join(here, 'inject.ts'), formats: ['iife'], name: 'noteClipInject', fileName: () => 'inject.js' },
  },
});
const js = readFileSync(join(out, 'inject.js'), 'utf8');
rmSync(out, { recursive: true, force: true });
const target = join(here, '..', 'src', 'share', 'clipScript.ts');
writeFileSync(target, `// 자동 생성 파일 — 고치지 말고 mobile/clip/ 를 고친 뒤 npm run clip\n// prettier-ignore\nexport const CLIP_SCRIPT: string = ${JSON.stringify(js)};\n`);
console.log(`clipScript.ts ${(js.length / 1024).toFixed(0)} KB`);
