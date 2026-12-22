/** 웹 미리보기용 저장: localStorage (기기 앱은 kv.ts의 SQLite를 쓴다) */
const P = 'note.m.';

export const kv = {
  loadAll(): { t: string; k: string; v: unknown }[] {
    const out: { t: string; k: string; v: unknown }[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      if (!key.startsWith(P) || key.startsWith(`${P}blob|`)) continue; // 첨부 내용은 blobs.web.ts
      const rest = key.slice(P.length);
      const j = rest.indexOf('|');
      out.push({ t: rest.slice(0, j), k: rest.slice(j + 1), v: JSON.parse(localStorage.getItem(key)!) });
    }
    return out;
  },
  put(t: string, k: string, v: unknown) {
    localStorage.setItem(`${P}${t}|${k}`, JSON.stringify(v));
  },
  del(t: string, k: string) {
    localStorage.removeItem(`${P}${t}|${k}`);
  },
  clear(keep: string[] = []) {
    const gone: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      if (key.startsWith(P) && !keep.includes(key.slice(P.length).split('|')[0])) gone.push(key);
    }
    gone.forEach((k) => localStorage.removeItem(k));
  },
  batch(fn: () => void) {
    fn();
  },
};
