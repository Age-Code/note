// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { fileNoteContent, filesToImport, folderName, loadFolderSync, runFolderSync, saveFolderSync } from './folderSync';

const enc = (t: string) => new TextEncoder().encode(t).buffer as ArrayBuffer;

describe('폴더 동기화', () => {
  beforeEach(() => localStorage.clear());
  it('새 파일과 고친 파일만, 오래된 것부터', () => {
    const r = filesToImport([
      { rel: 'a.txt', size: 3, modified: 30 },
      { rel: 'b.png', size: 3, modified: 10 },
      { rel: 'big.mov', size: 900 * 1024 * 1024, modified: 5 },
      { rel: 'old.pdf', size: 3, modified: 1 },
    ], { 'old.pdf': 1, 'a.txt': 20 });
    expect(r.take.map((f) => f.rel)).toEqual(['b.png', 'a.txt']);
    expect(r.tooBig.map((f) => f.rel)).toEqual(['big.mov']);
  });
  it('글 파일은 글로, 그림은 그림으로, 나머지는 첨부로', () => {
    const t = fileNoteContent('메모/할 일.txt', enc('\uFEFF첫 줄\n\n둘째'), null) as { title: string; content: { content: { type: string }[] } };
    expect(t.title).toBe('할 일');
    expect(t.content.content.map((n) => n.type)).toEqual(['paragraph', 'paragraph', 'paragraph']);
    const i = fileNoteContent('사진.JPG', enc('x'), 'h') as { content: { content: { type: string; attrs?: { mime: string } }[] } };
    expect(i.content.content[0]).toMatchObject({ type: 'image', attrs: { mime: 'image/jpeg' } });
    const p = fileNoteContent('문서.pdf', enc('x'), 'h') as { content: { content: { type: string }[] } };
    expect(p.content.content[0].type).toBe('attachment');
  });
  it('폴더 이름', () => {
    expect(folderName('C:\\Users\\me\\Scans\\')).toBe('Scans');
    expect(folderName('/home/me/문서')).toBe('문서');
  });
  it('훑어서 노트를 만들고, 다시 돌리면 또 만들지 않는다. 없는 노트북은 폴더 이름으로 만든다', async () => {
    saveFolderSync('t', { folders: [{ path: '/x/Scans', notebookGuid: null, includeSub: true }], seen: {} });
    const notes: { nb: string; title: string }[] = [];
    const books: string[] = [];
    let files = [{ rel: 'a.txt', size: 2, modified: 1 }, { rel: 'sub/b.png', size: 2, modified: 2 }];
    const deps = {
      dbName: 't',
      createNotebook: async (name: string) => { books.push(name); return { guid: `nb-${name}` }; },
      notebookExists: async (g: string) => books.some((b) => `nb-${b}` === g),
      storeFile: async () => 'hash',
      createNote: async (nb: string, init: { title: string }) => { notes.push({ nb, title: init.title }); },
      scan: async (_root: string, rec: boolean) => (rec ? files : files.filter((f) => !f.rel.includes('/'))),
      read: async () => enc('hi'),
    };
    const r1 = await runFolderSync(deps);
    expect(r1.imported).toBe(2);
    expect(books).toEqual(['Scans']);
    expect(notes).toEqual([{ nb: 'nb-Scans', title: 'a' }, { nb: 'nb-Scans', title: 'b' }]);
    expect((await runFolderSync(deps)).imported).toBe(0);
    files = [...files, { rel: 'c.pdf', size: 2, modified: 3 }];
    expect((await runFolderSync(deps)).imported).toBe(1);
    expect(loadFolderSync('t').folders[0].notebookGuid).toBe('nb-Scans');
  });
});
