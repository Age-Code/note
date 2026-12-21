/*
 * 웹 앱 서비스 워커 — 브라우저 '앱 설치'(PWA)와 오프라인 시작용.
 * 빌드 때 vite.config.ts(pwaServiceWorker)가 맨 앞 __NOTE_SW__에 이번 빌드의 판 번호·파일 목록을 넣어 dist/sw.js로 낸다.
 * 설치 때 모든 .js·.css를 미리 받아 오프라인에서 처음 여는 화면(캘린더·설정 등 따로 받는 묶음)도 열린다.
 *
 * 원칙
 *  - 노트 데이터는 원래대로 IndexedDB + 동기화가 맡는다. /api·/mcp 요청은 절대 건드리지 않는다(가로채지 않음).
 *  - 화면(index.html)은 늘 네트워크 먼저: 서버에 새 판이 올라오면 바로 새 화면을 받는다. 연결이 없을 때만 저장해 둔 화면.
 *  - /assets/의 파일은 이름에 해시가 붙어 바뀌지 않으므로 저장본 먼저. 새 판이 켜지면 이번 빌드에 없는 옛 파일은 지운다.
 *  - 판이 바뀌면 sw.js 내용도 바뀌어 브라우저가 새 워커를 받고, 바로 넘겨받아(skipWaiting·claim) 옛 캐시가 남지 않는다.
 */
const BUILD = self.__NOTE_SW__ || { version: 'dev', precache: [], assets: [] };
const SHELL = `note-shell-${BUILD.version}`;
const ASSETS = 'note-assets';

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL);
      const queue = [...BUILD.precache];
      const one = async (url) => {
        // 해시 파일은 이름이 같으면 내용도 같다: 지난 판 캐시에 있으면 다시 받지 않고 옮겨 담는다
        if (url.startsWith('/assets/')) {
          const old = await caches.match(url);
          if (old) return cache.put(url, old);
        }
        return cache.add(new Request(url, { cache: 'reload' }));
      };
      // Pi가 한꺼번에 몰리지 않게 6개씩. 하나라도 못 받으면 설치를 실패시키지 않고(서버가 잠깐 바쁠 수 있음) 받은 것만 둔다
      await Promise.all(Array.from({ length: 6 }, async () => {
        while (queue.length) await one(queue.shift()).catch(() => {});
      }));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('note-shell-') && key !== SHELL) await caches.delete(key);
      }
      // 이번 빌드에 없는 옛 해시 파일 정리
      const keep = new Set(BUILD.assets);
      const assets = await caches.open(ASSETS);
      for (const req of await assets.keys()) {
        if (!keep.has(new URL(req.url).pathname)) await assets.delete(req);
      }
      await self.clients.claim();
    })(),
  );
});

/** 저장해도 되는 정상 응답인가 (서버는 없는 파일에 index.html을 돌려주므로 HTML은 걸러 낸다) */
function cacheable(res, wantHtml) {
  if (!res || !res.ok || res.type !== 'basic') return false;
  const html = (res.headers.get('content-type') || '').includes('text/html');
  return wantHtml ? html : !html;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const path = url.pathname;
  if (path.startsWith('/api/') || path === '/mcp' || path === '/sw.js') return;

  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const shell = () => caches.match('/index.html', { cacheName: SHELL });
        try {
          // 집 서버가 꺼지면 터널(Cloudflare)이 502·530 같은 오류 화면을 '응답'으로 준다. 연결이 끊긴 것과 똑같이
          // 저장해 둔 화면을 열어, 오프라인으로 쓰고(일기·노트는 이 기기에 저장) 연결되면 동기화하게 한다.
          // 응답이 오래 걸리면(서버가 반쯤 죽음) 10초 뒤 저장본으로
          const net = fetch(req);
          const slow = await Promise.race([net.then(() => false, () => false), new Promise((r) => setTimeout(() => r(true), 10_000))]);
          if (slow) {
            const cached = await shell();
            if (cached) return cached;
          }
          const res = await net;
          if (res.status >= 500) return (await shell()) || res;
          if (cacheable(res, true) && path === '/' && !url.search) {
            const copy = res.clone();
            event.waitUntil(caches.open(SHELL).then((c) => c.put('/index.html', copy)));
          }
          return res;
        } catch (err) {
          const cached = await shell();
          if (cached) return cached;
          throw err;
        }
      })(),
    );
    return;
  }

  if (path.startsWith('/assets/')) {
    event.respondWith(
      (async () => {
        const hit = (await caches.match(req, { cacheName: SHELL })) || (await caches.match(req, { cacheName: ASSETS }));
        if (hit) return hit;
        const res = await fetch(req);
        if (cacheable(res, false)) {
          const copy = res.clone();
          event.waitUntil(caches.open(ASSETS).then((c) => c.put(req, copy)));
        }
        return res;
      })(),
    );
    return;
  }

  // 아이콘·manifest·로고·vendor 등: 네트워크 먼저, 끊기면 저장본
  if (BUILD.precache.includes(path)) {
    const saved = async () => (await caches.match(path, { cacheName: SHELL })) || Response.error();
    event.respondWith(fetch(req).then(async (res) => (res.status >= 500 ? (await caches.match(path, { cacheName: SHELL })) || res : res), saved));
  }
});
