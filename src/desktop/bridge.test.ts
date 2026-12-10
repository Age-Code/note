import { describe, expect, it } from 'vitest';
import { isRunnableFile } from './bridge';

describe('첨부 열기: 실행 파일은 바로 열지 않는다', () => {
  it('실행 파일 형식', () => {
    for (const n of ['setup.exe', 'a.EXE', 'run.bat', 'x.ps1', 'invoice.pdf.exe', 'evil.exe. ', 'install.command', 'a.app', 'script.sh', 'link.lnk', 'run.py', 'help.chm', 'app.appref-ms', 'macro.docm', 'sheet.xlsm', 'page.html', 'pic.svg', 'noext', 'report.pdf.scr', 'old.doc', 'old.xls', 'old.ppt']) expect(isRunnableFile(n)).toBe(true);
    for (const n of ['invoice.pdf', 'photo.png', 'notes.txt', 'song.mp3', 'Report.PDF', 'a.docx', 'clip.mov ']) expect(isRunnableFile(n)).toBe(false);
  });
});
