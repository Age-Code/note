/**
 * 배경 스크립트(서비스 워커): 팝업의 저장 요청과 오른쪽 클릭 메뉴를 처리한다.
 * 오른쪽 클릭 메뉴는 마지막으로 고른 노트북에 바로 저장하고, 결과를 아이콘 배지(✓ / !)로 알린다.
 */
import { clip, imageDoc, linkDoc, type ClipRequest } from './save';
import { loadSettings } from './settings';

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

chrome.runtime.onMessage.addListener((msg: { type?: string; req?: ClipRequest }, sender, reply) => {
  // 저장 요청은 이 확장의 팝업에서만 받는다 (웹 페이지에 들어간 스크립트가 보낸 것은 무시)
  // (팝업을 탭으로 열어도 되게 탭 여부 대신 보낸 페이지 주소가 이 확장의 것인지 본다)
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
  if (msg?.type !== 'clip' || !msg.req) return false;
  void clip(msg.req).then(async (r) => {
    await badge(msg.req!.tabId, r.ok, r.ok ? `저장했습니다: ${r.title}` : `저장하지 못했습니다: ${r.error}`);
    reply(r);
  });
  return true; // 비동기로 답한다
});
