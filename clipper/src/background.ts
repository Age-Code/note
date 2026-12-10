/**
 * 배경 스크립트(서비스 워커): 팝업의 저장 요청과 오른쪽 클릭 메뉴를 처리한다.
 * 오른쪽 클릭 메뉴는 마지막으로 고른 노트북에 바로 저장하고, 결과를 아이콘 배지(✓ / !)로 알린다.
 */
import { clip, imageDoc, linkDoc, type ClipRequest } from './save';
import { loadSettings } from './settings';
import { ApiError, createHttp } from '../../src/core/api';
import { randomSecretWeb, sha256HexWeb, startGoogleAppLogin } from '../../src/core/googleLogin';
import { finishLogin, getLogin, setLogin } from './login';

type Contexts = NonNullable<chrome.contextMenus.CreateProperties['contexts']>;
const MENUS: { id: string; title: string; contexts: Contexts }[] = [
  { id: 'page', title: 'note에 이 페이지 본문 저장', contexts: ['page'] },
  { id: 'selection', title: 'note에 고른 글 저장', contexts: ['selection'] },
  { id: 'image', title: 'note에 이 이미지 저장', contexts: ['image'] },
  { id: 'link', title: 'note에 이 링크 저장', contexts: ['link'] },
];

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    for (const m of MENUS) chrome.contextMenus.create({ id: m.id, title: m.title, contexts: m.contexts });
  });
});

async function badge(tabId: number | undefined, ok: boolean, title: string) {
  const opts = tabId != null ? { tabId } : {};
  await chrome.action.setBadgeBackgroundColor({ ...opts, color: ok ? '#2FA4B8' : '#F2673F' });
  await chrome.action.setBadgeText({ ...opts, text: ok ? '✓' : '!' });
  await chrome.action.setTitle({ ...opts, title });
  setTimeout(() => void chrome.action.setBadgeText({ ...opts, text: '' }), ok ? 4000 : 15000);
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) return;
  const s = await loadSettings();
  const base: ClipRequest = { tabId: tab.id, mode: 'article', notebookGuid: s.lastNotebook };
  await chrome.action.setBadgeText({ tabId: tab.id, text: '…' });
  let r;
  if (info.menuItemId === 'image' && info.srcUrl) {
    r = await clip(base, { title: tab.title ?? '', url: info.pageUrl ?? tab.url ?? '', doc: imageDoc(info.srcUrl) });
  } else if (info.menuItemId === 'link' && info.linkUrl) {
    const title = info.selectionText?.trim() || info.linkUrl;
    r = await clip(base, { title, url: info.linkUrl, doc: linkDoc(info.linkUrl, title) });
  } else {
    r = await clip({ ...base, mode: info.menuItemId === 'selection' ? 'selection' : 'article' });
  }
  await badge(tab.id, r.ok, r.ok ? `저장했습니다: ${r.title}` : `저장하지 못했습니다: ${r.error}`);
});

// ───── Google 로그인: 새 탭에서 로그인하는 동안 팝업은 닫히므로 여기서 끝났는지 묻는다 ─────

const GOOGLE_TIMEOUT = 10 * 60_000;
let polling = false;

async function startGoogle(serverUrl: string): Promise<{ code: string }> {
  const http = createHttp({ baseUrl: serverUrl });
  const secret = randomSecretWeb();
  const g = await startGoogleAppLogin({ baseUrl: serverUrl, http, secret, sha256Hex: sha256HexWeb });
  const tab = await chrome.tabs.create({ url: g.url });
  await setLogin({ kind: 'google', serverUrl, secret, code: g.code, tabId: tab.id, until: Date.now() + GOOGLE_TIMEOUT });
  void pollGoogle();
  return { code: g.code };
}

async function pollGoogle() {
  if (polling) return;
  polling = true;
  try {
    for (;;) {
      // 매번 확장 저장소를 읽는다: 취소를 알아채고, 서비스 워커가 쉬는 동안 꺼지지 않게 한다
      const st = await getLogin();
      if (st?.kind !== 'google') return;
      if (Date.now() > st.until) return void (await setLogin({ kind: 'error', message: 'Google 로그인을 기다리다 시간이 지났습니다. 다시 시도하세요.' }));
      try {
        const r = (await createHttp({ baseUrl: st.serverUrl, timeoutMs: 15_000 })('POST', '/api/auth/google/poll', { secret: st.secret })) as { pending?: boolean } | null;
        if (r && !r.pending) {
          if ((await getLogin())?.kind !== 'google') return; // 그 사이 취소
          const done = await finishLogin(st.serverUrl, r);
          await closeLoginTab(st.tabId, st.serverUrl);
          await badge(undefined, true, done === 'done' ? '로그인했습니다. 아이콘을 눌러 저장하세요.' : '2단계 인증 코드를 넣어 주세요. 아이콘을 누르세요.');
          await chrome.action.openPopup?.().catch(() => undefined);
          return;
        }
      } catch (e) {
        // 잠깐 끊긴 것은 다시 묻고, 서버가 준 오류(취소·가입 막힘 등)는 팝업에 보여 준다
        if (!(e instanceof ApiError) || e.status !== 0) {
          return void (await setLogin({ kind: 'error', message: e instanceof Error ? e.message : String(e) }));
        }
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
  } finally {
    polling = false;
  }
}

/** 로그인에 쓴 탭('로그인했습니다' 화면)이 아직 내 서버 주소면 닫는다 */
async function closeLoginTab(tabId: number | undefined, serverUrl: string) {
  if (tabId == null) return;
  try {
    const t = await chrome.tabs.get(tabId);
    if (t.url?.startsWith(`${serverUrl}/api/auth/google/`)) await chrome.tabs.remove(tabId);
  } catch {
    /* 이미 닫힘 */
  }
}

type Msg = { type?: string; req?: ClipRequest; serverUrl?: string };

chrome.runtime.onMessage.addListener((msg: Msg, sender, reply) => {
  // 저장 요청은 이 확장의 팝업에서만 받는다 (웹 페이지에 들어간 스크립트가 보낸 것은 무시)
  // (팝업을 탭으로 열어도 되게 탭 여부 대신 보낸 페이지 주소가 이 확장의 것인지 본다)
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
  if (msg?.type === 'googleStart' && msg.serverUrl) {
    startGoogle(msg.serverUrl).then(
      (r) => reply({ ok: true, ...r }),
      (e) => reply({ ok: false, error: e instanceof Error ? e.message : String(e) }),
    );
    return true;
  }
  if (msg?.type === 'googleResume') {
    void pollGoogle();
    return false;
  }
  if (msg?.type !== 'clip' || !msg.req) return false;
  void clip(msg.req).then(async (r) => {
    await badge(msg.req!.tabId, r.ok, r.ok ? `저장했습니다: ${r.title}` : `저장하지 못했습니다: ${r.error}`);
    reply(r);
  });
  return true; // 비동기로 답한다
});
