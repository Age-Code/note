// 편집기 페이지를 빌드해 JS·CSS를 HTML 하나에 넣고, 앱이 import 할 수 있는 TS 문자열로 저장한다.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const vite = join(repo, 'node_modules', '.bin', 'vite');
execFileSync(vite, ['build', '--config', join(here, 'vite.config.mjs'), '--logLevel', 'warn'], { cwd: repo, stdio: 'inherit' });

const dist = join(here, 'dist');
let html = readFileSync(join(dist, 'index.html'), 'utf8');
const assets = join(dist, 'assets');
for (const f of readdirSync(assets)) {
  const body = readFileSync(join(assets, f), 'utf8');
  if (f.endsWith('.js')) {
    html = html.replace(new RegExp(`<script[^>]*src="\\./assets/${f.replace('.', '\\.')}"[^>]*></script>`), () => `<script type="module">${body.replace(/<\/script/gi, '<\\/script')}</script>`);
  } else if (f.endsWith('.css')) {
    // 수식 글꼴(KaTeX)은 woff2만 남긴다 — 휴대폰 WebView는 모두 woff2를 읽고, 편집기 HTML이 1MB 넘게 줄어든다
    const css = body.replace(/,\s*url\(data:(?:font|application)\/[^)]*\)\s*format\("(?:woff|truetype)"\)/g, '');
    html = html.replace(new RegExp(`<link[^>]*href="\\./assets/${f.replace('.', '\\.')}"[^>]*>`), () => `<style>${css}</style>`);
  }
}
if (/\.\/assets\//.test(html)) throw new Error('편집기 HTML에 묶이지 않은 파일이 남았습니다');
const out = join(here, '..', 'src', 'editor', 'editorHtml.ts');
writeFileSync(out, `// 자동 생성 파일 — 고치지 말고 mobile/editor/ 를 고친 뒤 npm run editor\n// prettier-ignore\nexport const EDITOR_HTML: string = ${JSON.stringify(html)};\n`);
console.log(`editorHtml.ts ${(html.length / 1024).toFixed(0)} KB`);
