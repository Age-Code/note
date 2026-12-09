/**
 * 노트 인쇄 · PDF로 저장 — 지금 그려진 본문(그림·수식이 들어간 화면)을 그대로 인쇄용 칸에 옮기고 브라우저 인쇄 창을 연다.
 * 인쇄 창의 '대상'에서 'PDF로 저장'을 고르면 PDF 파일이 된다. 데스크톱 앱(Tauri)도 같은 window.print()를 쓴다.
 * 인쇄하는 동안은 @media print 규칙(index.css)이 앱 화면을 숨기고 이 칸만 보인다.
 */
const ROOT_ID = 'sn-print-root';

/** 인쇄에 필요 없는 버튼·입력 칸 빼기 */
function cleaned(src: HTMLElement): HTMLElement {
  const c = src.cloneNode(true) as HTMLElement;
  c.querySelectorAll('button, .sn-ai-file, [data-print="hide"], .ProseMirror-gapcursor, .ProseMirror-separator').forEach((e) => e.remove());
  c.querySelectorAll('[contenteditable]').forEach((e) => e.removeAttribute('contenteditable'));
  c.removeAttribute('contenteditable');
  // 접힌 토글은 인쇄 때 펼친다
  c.querySelectorAll('[data-type="detailsContent"][hidden]').forEach((e) => e.removeAttribute('hidden'));
  c.querySelectorAll('[data-type="details"]').forEach((e) => e.classList.add('is-open'));
  return c;
}

export function printNote(title: string, body: HTMLElement | null, meta?: string, many = false) {
  if (!body) return;
  document.getElementById(ROOT_ID)?.remove();
  const root = document.createElement('div');
  root.id = ROOT_ID;
  if (!many) {
    const h = document.createElement('h1');
    h.className = 'sn-print-title';
    h.textContent = title || '제목 없음';
    root.append(h);
  }
  if (meta) {
    const m = document.createElement('div');
    m.className = 'sn-print-meta';
    m.textContent = meta;
    root.append(m);
  }
  const content = cleaned(body);
  if (!many) content.classList.add('sn-prose');
  root.append(content);
  document.body.append(root);
  const prevTitle = document.title;
  // PDF로 저장할 때 파일 이름이 된다
  document.title = (title || '제목 없음').replace(/[\\/:*?"<>|]/g, '_');
  const prevTheme = document.documentElement.dataset.theme;
  document.documentElement.dataset.theme = 'light';
  document.body.classList.add('sn-printing');
  const done = () => {
    document.body.classList.remove('sn-printing');
    if (prevTheme) document.documentElement.dataset.theme = prevTheme;
    document.title = prevTitle;
    root.remove();
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  // 그림이 다 그려진 뒤 인쇄 (blob: 주소라 금방)
  const imgs = [...root.querySelectorAll('img')].filter((i) => !i.complete);
  void Promise.all(imgs.map((i) => new Promise((r) => { i.onload = i.onerror = r; }))).then(() => {
    setTimeout(() => {
      window.print();
      // afterprint가 오지 않는 환경 대비
      setTimeout(() => { if (document.body.contains(root)) done(); }, 60_000);
    }, 50);
  });
}

/** 여러 노트를 한 번에 (노트북 전체 PDF). 노트마다 새 쪽에서 시작 */
export function printNotes(docTitle: string, items: { title: string; meta?: string; body: HTMLElement }[]) {
  if (!items.length) return;
  const wrap = document.createElement('div');
  items.forEach((it, i) => {
    const sec = document.createElement('section');
    if (i) sec.style.breakBefore = 'page';
    const h = document.createElement('h1');
    h.className = 'sn-print-title';
    h.textContent = it.title;
    sec.append(h);
    if (it.meta) {
      const m = document.createElement('div');
      m.className = 'sn-print-meta';
      m.textContent = it.meta;
      sec.append(m);
    }
    it.body.classList.add('sn-prose');
    sec.append(it.body);
    wrap.append(sec);
  });
  printNote(docTitle, wrap, undefined, true);
}
