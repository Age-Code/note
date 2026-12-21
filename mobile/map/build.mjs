// 일기 지도 페이지: Leaflet(JS·CSS)과 page.js를 HTML 하나에 넣어 앱이 import 할 TS 문자열로 저장한다.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const leaflet = join(repo, 'node_modules', 'leaflet', 'dist');
const js = readFileSync(join(leaflet, 'leaflet.js'), 'utf8');
// 표식 그림(marker-icon.png 등)은 쓰지 않는다 (핀은 divIcon)
const css = readFileSync(join(leaflet, 'leaflet.css'), 'utf8').replace(/url\(images\/[^)]*\)/g, 'none');
const page = readFileSync(join(here, 'page.js'), 'utf8');
const style = `
html,body,#map{margin:0;padding:0;width:100%;height:100%;background:#e8e6e1;font-family:-apple-system,system-ui,sans-serif}
body.dark #map{background:#222}
.pin span{display:block;width:22px;height:22px;margin:2px;border-radius:50%;background:#F2673F;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.35);box-sizing:border-box}
.pop .t{font-weight:600;font-size:14px;margin-bottom:2px}.pop .d{color:#666;font-size:12px;margin-bottom:6px}
.pop button{border:0;border-radius:14px;background:#2FA4B8;color:#fff;font-size:13px;padding:5px 14px}
`;
const esc = (s) => s.replace(/<\/script/gi, '<\\/script');
const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<style>${css}${style}</style></head><body><div id="map"></div><script>${esc(js)}</script><script>${esc(page)}</script></body></html>`;
const out = join(here, '..', 'src', 'ui', 'mapHtml.ts');
writeFileSync(out, `// 자동 생성 파일 — 고치지 말고 mobile/map/ 를 고친 뒤 npm run map\n// prettier-ignore\nexport const MAP_HTML: string = ${JSON.stringify(html)};\n`);
console.log(`mapHtml.ts ${(html.length / 1024).toFixed(0)} KB`);
