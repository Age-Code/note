import { describe, expect, it } from 'vitest';
import { diaryMatches, type DiaryNote } from './diary';
import { blocksHtml, diaryBlocks, exportFileName, inDays } from './diaryExport';
import { DiaryLinkApi, diaryLinkUrl, linkNote, MAX_LINK_ENTRIES } from './diaryLinks';
import { memoryAlerts } from './tasks';
import { appSettings } from './settings';
import type { Note } from './types';

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const diary = (guid: string, occurredAt: number, o: Partial<Note> = {}, d: Partial<DiaryNote['diary']> = {}) =>
  ({ guid, title: '', contentText: '', content: { type: 'doc', content: [] }, tagGuids: [], active: true, attributes: {}, ...o, diary: { occurredAt, ...d } }) as unknown as DiaryNote;

describe('일기 찾기', () => {
  const n = diary('a', at(2026, 1, 3), { title: '첫날', contentText: '바다를 봤다', tagGuids: ['t1', '없는태그'] }, { placeName: '포항 두호동', people: ['아내'] });
  const names: Record<string, string> = { t1: '겨울여행' };
  const hit = (q: string) => diaryMatches(n, q, (g) => names[g]);
  it('제목·본문·장소·사람·날짜·태그로 찾는다', () => {
    for (const q of ['', ' 첫날 ', '바다', '두호동', '아내', '2026-01', '겨울', '#겨울여행']) expect(hit(q), q).toBe(true);
    expect(hit('여름')).toBe(false);
  });
  it('#을 붙이면 태그만 본다', () => {
    expect(hit('#바다')).toBe(false);
  });
});

describe('몇 년 전 오늘 알림', () => {
  const list = [diary('a', at(2024, 12, 25), { title: '성탄' }), diary('b', at(2025, 12, 25), {}, { placeName: '포항' }), diary('c', at(2023, 12, 27)), diary('trash', at(2022, 12, 26), { active: false })] as Note[];
  it('그런 일기가 있는 날 아침 9시에 하나씩, 가까운 해를 앞세운다', () => {
    const r = memoryAlerts(list, at(2026, 12, 24), at(2026, 12, 31));
    expect(r.map((x) => [x.key, x.at, x.title, x.body, x.target.guid])).toEqual([
      ['memory:2026-12-25', at(2026, 12, 25, 9), '1년 전 오늘', '2025-12-25 포항 외 1개', 'b'],
      ['memory:2026-12-27', at(2026, 12, 27, 9), '3년 전 오늘', '2023-12-27', 'c'],
    ]);
  });
  it('구간의 끝을 지킨다, 일기가 없거나 구간이 거꾸로면 없음', () => {
    expect(memoryAlerts(list, at(2026, 12, 25, 9) + 1, at(2026, 12, 26))).toEqual([]);
    expect(memoryAlerts(list, at(2026, 12, 25, 0), at(2026, 12, 25, 9))).toHaveLength(1);
    expect(memoryAlerts([], 0, at(2026, 1, 1))).toEqual([]);
    expect(memoryAlerts(list, at(2026, 12, 31), at(2026, 12, 24))).toEqual([]);
  });
  it('기본은 꺼짐, 켠 값은 다른 설정과 함께 남는다', () => {
    expect(appSettings(undefined).diary).toEqual({ memories: false });
    expect(appSettings({ diary: { memories: true } }).diary!.memories).toBe(true);
  });
});

describe('여행기 내보내기', () => {
  const img = (hash: string) => ({ type: 'image', attrs: { hash, mime: 'image/webp', caption: '<바다>' } });
  const list = [
    diary('b', at(2026, 1, 4, 23), { title: '둘째 날 <b>', content: { type: 'doc', content: [img('x'.repeat(32)), img('y'.repeat(32))] } }),
    diary('a', at(2026, 1, 3, 0), { title: '첫날', content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '줄\n<script>alert(1)</script>', marks: [{ type: 'bold' }] }] }] } }),
  ];
  it('기간은 끝 날까지, 날짜순', () => {
    expect(inDays(list, '2026-01-03', '2026-01-04').map((n) => n.guid)).toEqual(['a', 'b']);
    expect(inDays(list, '2026-01-04', '2026-01-04').map((n) => n.guid)).toEqual(['b']);
  });
  it('블록과 HTML: 글은 이스케이프, 못 읽은 사진은 세고 뺀다', async () => {
    const { blocks, missing } = await diaryBlocks('여행', list, async (h) => (h[0] === 'x' ? { data: new Uint8Array(200).fill(7), mime: 'image/jpeg', width: 10, height: 10 } : null));
    expect(missing).toBe(1);
    const html = blocksHtml('여행', blocks);
    expect(html).not.toContain('<script>');
    expect(html).toContain('<b>줄<br>&lt;script&gt;');
    expect(html).toContain('둘째 날 &lt;b&gt;');
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(html).toMatch(/src="data:image\/jpeg;base64,[A-Za-z0-9+/=]+"/);
    expect(html).toContain('<figcaption>&lt;바다&gt;');
    expect(html.indexOf('첫날')).toBeLessThan(html.indexOf('둘째 날'));
  });
  it('파일 이름', () => {
    expect(exportFileName('a/b:c', 'pdf')).toBe('a_b_c.pdf');
    expect(exportFileName('', 'docx')).toBe('일기.docx');
  });
});

describe('일기 링크', () => {
  it('주소·설명·개수 한도', async () => {
    expect(diaryLinkUrl('https://a.b/', 'x/y')).toBe('https://a.b/?diary=x%2Fy');
    const l = { token: 't', title: 'x', count: 3, password: true, hideLocation: true, created: 0, expires: 5 };
    expect(linkNote(l, 10)).toBe('3개 · 🔒 · 위치 숨김 · 기한 지남');
    let sent = 0;
    const api = new DiaryLinkApi(async () => { sent++; return { token: 't', count: 1 }; });
    await expect(api.create({ title: '', guids: Array(MAX_LINK_ENTRIES + 1).fill('g') })).rejects.toThrow('기간을 나눠');
    expect(sent).toBe(0);
  });
});
