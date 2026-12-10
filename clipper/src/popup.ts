/**
 * 클리퍼 팝업: 로그인(서버 주소 + Google 또는 이메일·비밀번호, 2단계 인증) → 제목, 저장 방식, 노트북, 태그, 메모 → 저장.
 * 실제 저장은 배경 스크립트가 한다(팝업을 닫아도 끝까지 저장됨).
 * 시험용으로 popup.html?tab=<탭 id> 처럼 열면 그 탭을 저장 대상으로 쓴다.
 */
import { ApiError, createHttp } from '../../src/core/api';
import { MODE_LABEL, isMailUrl, isPdfUrl, normalizeServerUrl, splitTags, type ClipMode, type ClipTargets } from '../../src/core/clip';
import type { ClipRequest, ClipResult } from './save';
import { api } from './save';
import { loadSettings, saveSettings } from './settings';
import { finishLogin, getLogin, probe, setLogin, verifyTwoFactor, type LoginState } from './login';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const BASE_MODES: ClipMode[] = ['article', 'page', 'selection', 'bookmark', 'screenshot'];
let MODES: ClipMode[] = BASE_MODES;
const HELP: Record<ClipMode, string> = {
  article: '광고·메뉴를 빼고 글과 그림만 저장합니다.',
  page: '페이지 전체를 저장합니다(그림은 내 서버에 함께 저장).',
  selection: '페이지에서 고른 부분만 저장합니다.',
  bookmark: '제목·설명·대표 그림과 링크만 저장합니다.',
  screenshot: '지금 보이는 화면을 그림으로 저장합니다.',
  email: '열어 둔 메일(대화)의 제목·보낸 사람·본문·그림을 저장합니다.',
  pdf: 'PDF 파일을 그대로 첨부로 저장합니다(찾기·글자 인식은 노트에서).',
};

let mode: ClipMode = 'article';
let tab: chrome.tabs.Tab | null = null;

async function targetTab(): Promise<chrome.tabs.Tab | null> {
  const id = Number(new URLSearchParams(location.search).get('tab'));
  if (id) return chrome.tabs.get(id);
  const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
  return t ?? null;
}

function renderModes(hasSelection: boolean) {
  const box = $('modes');
  box.textContent = '';
  for (const m of MODES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = MODE_LABEL[m];
    b.dataset.mode = m;
    b.disabled = m === 'selection' && !hasSelection;
    if (b.disabled) b.title = '페이지에서 글을 먼저 고르세요';
    b.setAttribute('aria-pressed', String(m === mode));
    b.onclick = () => {
      mode = m;
      renderModes(hasSelection);
    };
    box.appendChild(b);
  }
  $('modeHelp').textContent = HELP[mode];
}

function fillTargets(t: ClipTargets, last: string | null) {
  const sel = $<HTMLSelectElement>('notebook');
  sel.textContent = '';
  if (!t.notebooks.length) sel.append(new Option('내 노트북 (새로 만듦)', ''));
  const def = t.notebooks.find((n) => n.guid === last) ?? t.notebooks.find((n) => n.isDefault) ?? t.notebooks[0];
  for (const n of t.notebooks) sel.append(new Option(n.stack ? `${n.stack} › ${n.name}` : n.name, n.guid, false, n.guid === def?.guid));
  const dl = $('tagList');
  dl.textContent = '';
  for (const tg of t.tags) dl.append(new Option(tg.name));
}

async function showClip() {
  const s = await loadSettings();
  $('who').textContent = s.email ?? '';
  tab = await targetTab();
  if (!tab?.id || !/^https?:/i.test(tab.url ?? '')) {
    only('blocked');
    return;
  }
  only('clip');
  // 비워 두면 페이지에서 뽑은 제목(og:title 등)을 쓴다
  $<HTMLInputElement>('title').placeholder = tab.title ?? '';

  // 고른 글이 있으면 '선택 영역'을 기본으로
  let hasSelection = false;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => window.__noteHasSelection?.() ?? false });
    hasSelection = !!r?.result;
  } catch {
    /* 읽을 수 없는 페이지: 북마크·화면 캡처만 */
  }
  // PDF 보기·메일 화면이면 그에 맞는 방식을 앞에 두고 기본으로
  const url = tab.url ?? '';
  const special: ClipMode | null = isPdfUrl(url) ? 'pdf' : isMailUrl(url) ? 'email' : null;
  MODES = special === 'pdf' ? ['pdf', 'bookmark', 'screenshot'] : special ? [special, ...BASE_MODES] : BASE_MODES;
  const last = MODES.includes(s.lastMode) && s.lastMode !== 'selection' ? s.lastMode : MODES[0];
  mode = hasSelection ? 'selection' : special ?? last;
  renderModes(hasSelection);

  try {
    const { api: a } = await api();
    fillTargets(await a.targets(), s.lastNotebook);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return showLogin('로그인이 끝났습니다. 다시 로그인하세요.');
    fillTargets({ notebooks: [], tags: [] }, null);
    showResult(false, esc(e instanceof Error ? e.message : String(e)));
  }
}

const PANELS = ['login', 'googleWait', 'twofa', 'clip', 'blocked'] as const;
function only(id: (typeof PANELS)[number] | null) {
  for (const p of PANELS) $(p).hidden = p !== id;
}

async function showLogin(msg = '') {
  const s = await loadSettings();
  only('login');
  $('who').textContent = '';
  const server = $<HTMLInputElement>('server');
  server.value = s.serverUrl;
  $<HTMLInputElement>('email').value = s.email ?? '';
  $('loginErr').textContent = msg;
  server.focus();
  // 처음이면: 지금 보고 있는 탭이 note 서버(웹 화면)인지 보고 주소를 채운다
  if (!s.serverUrl) {
    const t = await targetTab();
    const origin = /^https?:/i.test(t?.url ?? '') ? new URL(t!.url!).origin : '';
    if (origin && (await probe(origin, 2500)) && !server.value) {
      server.value = origin;
      $('serverHint').textContent = '지금 연 note 페이지에서 서버 주소를 가져왔습니다.';
      $('serverHint').hidden = false;
    }
  }
  await checkServer();
  if (server.value) ($<HTMLInputElement>(s.email ? 'password' : 'email')).focus();
}

/** 서버 주소가 note 서버면 Google 로그인 단추를 보인다 (서버에 Google 로그인이 켜져 있을 때만) */
let checking = 0;
async function checkServer() {
  const n = ++checking;
  const v = $<HTMLInputElement>('server').value.trim();
  const h = v ? await probe(v, 4000) : null;
  if (n !== checking) return;
  $('googleBtn').hidden = $('orLine').hidden = !h?.google;
}
$('server').addEventListener('change', () => void checkServer());

async function showLoginState(st: LoginState) {
  if (st.kind === 'google') {
    only('googleWait');
    $('googleCode').textContent = st.code;
    void chrome.runtime.sendMessage({ type: 'googleResume' }).catch(() => undefined);
  } else if (st.kind === 'twofa') {
    only('twofa');
    $<HTMLInputElement>('otp').value = '';
    $('otpErr').textContent = '';
    $('otp').focus();
  } else {
    await setLogin(null);
    await showLogin(st.message);
  }
}

/** 처음 열 때·로그인 상태가 바뀔 때: 로그인 됨 → 저장 화면, 진행 중 → 그 단계, 아니면 로그인 */
async function route() {
  const s = await loadSettings();
  if (s.token && s.serverUrl) return showClip();
  const st = await getLogin();
  return st ? showLoginState(st) : showLogin();
}

$('googleBtn').addEventListener('click', async () => {
  const serverUrl = normalizeServerUrl($<HTMLInputElement>('server').value);
  const btn = $<HTMLButtonElement>('googleBtn');
  btn.disabled = true;
  $('loginErr').textContent = '';
  try {
    if (!(await probe(serverUrl))) throw new Error('note 서버를 찾지 못했습니다. 주소를 확인하세요.');
    const r = (await chrome.runtime.sendMessage({ type: 'googleStart', serverUrl })) as { ok: boolean; error?: string };
    if (!r?.ok) throw new Error(r?.error ?? 'Google 로그인을 시작하지 못했습니다.');
    await route();
  } catch (err) {
    $('loginErr').textContent = err instanceof Error ? err.message : String(err);
  } finally {
    btn.disabled = false;
  }
});

$('googleCancel').addEventListener('click', async () => {
  await setLogin(null);
  await showLogin();
});

$('twofa').addEventListener('submit', async (e) => {
  e.preventDefault();
  const st = await getLogin();
  if (st?.kind !== 'twofa') return route();
  const btn = $<HTMLButtonElement>('otpBtn');
  btn.disabled = true;
  $('otpErr').textContent = '';
  try {
    await verifyTwoFactor(st, $<HTMLInputElement>('otp').value);
    await route();
  } catch (err) {
    if (!(await getLogin())) return showLogin(err instanceof Error ? err.message : String(err));
    $('otpErr').textContent = err instanceof Error ? err.message : String(err);
  } finally {
    btn.disabled = false;
  }
});

$('otpBack').addEventListener('click', async (e) => {
  e.preventDefault();
  await setLogin(null);
  await showLogin();
});

// 배경에서 Google 로그인이 끝나면(팝업을 탭으로 열어 둔 경우 등) 바로 넘어간다
chrome.storage.onChanged.addListener((ch, area) => {
  if (!$('googleWait').hidden && ((area === 'session' && 'login' in ch) || (area === 'local' && 'token' in ch))) void route();
});

function showResult(ok: boolean, html: string) {
  const r = $('result');
  r.className = ok ? '' : 'bad';
  r.innerHTML = html;
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const serverUrl = normalizeServerUrl($<HTMLInputElement>('server').value);
  const email = $<HTMLInputElement>('email').value.trim();
  const btn = $<HTMLButtonElement>('loginBtn');
  btn.disabled = true;
  $('loginErr').textContent = '';
  try {
    if (!(await probe(serverUrl))) throw new Error('note 서버를 찾지 못했습니다. 주소와 포트를 확인하세요.');
    const r = await createHttp({ baseUrl: serverUrl })('POST', '/api/auth/login', { email, password: $<HTMLInputElement>('password').value });
    await finishLogin(serverUrl, r);
    $<HTMLInputElement>('password').value = '';
    await route();
  } catch (err) {
    $('loginErr').textContent = err instanceof Error ? err.message : String(err);
  } finally {
    btn.disabled = false;
  }
});

$('logout').addEventListener('click', async (e) => {
  e.preventDefault();
  const s = await loadSettings();
  // 서버 세션도 끊는다 (실패해도 이 브라우저의 토큰은 지움)
  if (s.token) await createHttp({ baseUrl: s.serverUrl, token: () => s.token })('POST', '/api/auth/logout').catch(() => undefined);
  await saveSettings({ token: null });
  await showLogin();
});

$('clip').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!tab?.id) return;
  const btn = $<HTMLButtonElement>('saveBtn');
  btn.disabled = true;
  btn.textContent = mode === 'screenshot' ? '캡처하는 중…' : '저장하는 중…';
  showResult(true, '');
  const req: ClipRequest = {
    tabId: tab.id,
    mode,
    title: $<HTMLInputElement>('title').value,
    notebookGuid: $<HTMLSelectElement>('notebook').value || null,
    tags: splitTags($<HTMLInputElement>('tags').value),
    comment: $<HTMLTextAreaElement>('comment').value,
  };
  const r = (await chrome.runtime.sendMessage({ type: 'clip', req })) as ClipResult;
  btn.disabled = false;
  btn.textContent = '저장';
  if (!r?.ok) {
    if (/로그인/.test(r?.error ?? '')) return showLogin(r.error);
    return showResult(false, esc(`저장하지 못했습니다: ${r?.error ?? '알 수 없는 오류'}`));
  }
  const imgs = r.images && r.images.saved + r.images.failed ? ` · 그림 ${r.images.saved}개${r.images.failed ? ` (못 받은 ${r.images.failed}개는 원래 주소로)` : ''}` : '';
  const fb = r.fellBack ? '<br><span class="muted small">본문을 찾지 못해 페이지 전체를 저장했습니다.</span>' : '';
  showResult(true, `✓ <b>${esc(r.title ?? '')}</b> 저장${esc(imgs)}${fb}<br><a href="${esc(r.openUrl ?? '#')}" target="_blank" rel="noopener">웹에서 열기</a>`);
});

$('ver').textContent = `v${chrome.runtime.getManifest().version}`;
void route();
