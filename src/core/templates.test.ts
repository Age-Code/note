import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { BUILTIN_TEMPLATES, DAILY_SOURCE, PREF_GUIDS, dayStart, fillText, instantiate, templateVars } from './templates';
import { summarize } from './content';
import { NoteDB } from '../db/db';
import { createRepo, dexieSyncStore } from '../db/repo';
import { MemorySyncServer, runSync } from './sync';

describe('템플릿 값 바꾸기', () => {
  const at = new Date(2026, 11, 8, 9, 5); // 2026-12-08 화요일 09:05
  it('{{날짜}} {{요일}} {{시각}} {{어제}} {{내일}}', () => {
    const v = templateVars(at);
    expect(fillText('{{날짜}} ({{요일}}) {{ 시각 }}', v)).toBe('2026-12-08 (화) 09:05');
    expect(fillText('{{어제}} → {{내일}}', v)).toBe('2026-12-07 → 2026-12-09');
    expect(fillText('{{모름}} 그대로', v)).toBe('{{모름}} 그대로');
  });
  it('본문 글자 안의 값도 바꾸고 원본은 건드리지 않는다', () => {
    const meeting = BUILTIN_TEMPLATES.find((b) => b.id === 'builtin:meeting')!;
    const before = JSON.stringify(meeting.content);
    const r = instantiate(meeting, at);
    expect(r.title).toBe('2026-12-08 회의');
    expect(summarize(r.content).contentText).toContain('2026-12-08 09:05');
    expect(JSON.stringify(meeting.content)).toBe(before);
  });
  it('기본 갤러리 본문은 모두 읽을 수 있는 문서다', () => {
    for (const b of BUILTIN_TEMPLATES) {
      expect(b.id.startsWith('builtin:')).toBe(true);
      expect(summarize(b.content).contentText.length).toBeGreaterThan(0);
    }
  });
});

describe('템플릿·데일리 노트 저장소', () => {
  let db: NoteDB;
  let repo: ReturnType<typeof createRepo>;
  beforeEach(() => {
    db = new NoteDB(`tpl-${Math.random()}`);
    repo = createRepo(db);
  });

  it('노트를 템플릿으로 저장하고 그 템플릿으로 새 노트를 만든다', async () => {
    const n = await repo.createNote(undefined, { title: '{{날짜}} 1:1', content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '안건' }] }] } });
    const tpl = (await repo.saveNoteAsTemplate(n.guid, '1:1 미팅'))!;
    expect(tpl.name).toBe('1:1 미팅');
    expect(tpl.dirty).toBe(true);
    const made = await repo.createNoteFromTemplate(tpl.guid, undefined, new Date(2026, 0, 2));
    expect(made.title).toBe('2026-01-02 1:1');
    expect(made.contentText).toBe('안건');
    await repo.updateTemplate(tpl.guid, { name: '주간 1:1', title: '1:1 ({{요일}})' });
    expect((await db.templates.get(tpl.guid))!.name).toBe('주간 1:1');
    await expect(repo.updateTemplate(tpl.guid, { name: '' })).rejects.toThrow();
  });

  it('빈 노트에 템플릿을 채운다 (제목이 있으면 남긴다)', async () => {
    const a = await repo.createNote();
    await repo.applyTemplateToNote(a.guid, 'builtin:todo');
    expect((await db.notes.get(a.guid))!.title).toMatch(/^할 일 \(/);
    expect((await db.notes.get(a.guid))!.hasUncheckedTodo).toBe(true);
    const b = await repo.createNote(undefined, { title: '내 제목' });
    await repo.applyTemplateToNote(b.guid, 'builtin:meeting');
    expect((await db.notes.get(b.guid))!.title).toBe('내 제목');
  });

  it('데일리 노트는 날짜마다 하나, 설정의 노트북·템플릿을 따른다', async () => {
    const nb = await repo.createNotebook('일기');
    await repo.setPref('daily', { notebookGuid: nb.guid, templateId: 'builtin:todo', autoCreate: false });
    const day = new Date(2026, 11, 8, 15, 0);
    const first = await repo.openDailyNote(day);
    expect(first.created).toBe(true);
    expect(first.note.notebookGuid).toBe(nb.guid);
    expect(first.note.attributes).toMatchObject({ source: DAILY_SOURCE, subjectDate: dayStart(day) });
    expect(first.note.title).toBe('할 일 (2026-12-08)');
    const again = await repo.openDailyNote(new Date(2026, 11, 8, 23, 59));
    expect(again).toMatchObject({ created: false, note: { guid: first.note.guid } });
    const next = await repo.openDailyNote(new Date(2026, 11, 9, 1));
    expect(next.created).toBe(true);
    // 휴지통에 넣으면 새로 만든다
    await repo.trashNote(next.note.guid);
    expect((await repo.openDailyNote(new Date(2026, 11, 9, 2))).created).toBe(true);
  });

  it('템플릿·설정도 동기화되고, 같은 설정 키는 기기가 달라도 한 객체다', async () => {
    const server = new MemorySyncServer();
    await repo.createTemplate('A');
    await repo.setPref('scratch', { text: '메모' });
    await runSync(dexieSyncStore(db), server);
    const db2 = new NoteDB(`tpl2-${Math.random()}`);
    const repo2 = createRepo(db2);
    await runSync(dexieSyncStore(db2), server);
    expect((await db2.templates.toArray()).map((t) => t.name)).toEqual(['A']);
    expect(await repo2.getPref('scratch')).toEqual({ text: '메모' });
    await repo2.setPref('scratch', { text: '두 번째 기기' });
    await runSync(dexieSyncStore(db2), server);
    await runSync(dexieSyncStore(db), server);
    expect(await repo.getPref('scratch')).toEqual({ text: '두 번째 기기' });
    expect((await db.prefs.get(PREF_GUIDS.scratch))!.dirty).toBe(false);
    // 템플릿 지우기도 전해진다
    await repo2.deleteTemplate((await db2.templates.toArray())[0].guid);
    await runSync(dexieSyncStore(db2), server);
    await runSync(dexieSyncStore(db), server);
    expect(await db.templates.count()).toBe(0);
  });
});

import { DEFAULT_LAYOUT, addWidget, canAdd, greeting, moveWidget, moveWidgetTo, normalizeLayout, removeWidget, scratchToDoc, setBackground, widgetSize } from './home';

describe('홈 위젯 배치', () => {
  it('깨진 값·모르는 위젯·겹친 위젯을 걸러 낸다', () => {
    expect(normalizeLayout(null)).toEqual(DEFAULT_LAYOUT);
    const l = normalizeLayout({ widgets: [{ id: 'a', type: 'notes' }, { id: 'b', type: 'notes' }, { id: 'c', type: 'nope' }, { id: 'a', type: 'tags' }, { id: 'd', type: 'pinned' }, { id: 'e', type: 'pinned' }] });
    expect(l.widgets.map((x) => x.id)).toEqual(['a', 'd', 'e']);
  });
  it('추가·삭제·순서 바꾸기 (한 개만 되는 위젯은 한 번만)', () => {
    let l = { widgets: [] as typeof DEFAULT_LAYOUT.widgets };
    l = addWidget(l, 'tasks');
    expect(canAdd(l, 'tasks')).toBe(false);
    expect(addWidget(l, 'tasks')).toBe(l);
    l = addWidget(addWidget(l, 'filtered'), 'filtered');
    expect(l.widgets.length).toBe(3);
    expect(l.widgets[1].query).toBe('todo:false');
    const [a, b] = l.widgets;
    l = moveWidget(l, a.id, 1);
    expect(l.widgets[1].id).toBe(a.id);
    expect(moveWidget(l, l.widgets[0].id, -1)).toBe(l);
    l = removeWidget(l, b.id);
    expect(l.widgets.map((x) => x.id)).not.toContain(b.id);
  });
  it('인사와 스크래치 패드 → 노트 본문', () => {
    expect(greeting(new Date(2026, 0, 1, 8))).toBe('좋은 아침이에요');
    expect(greeting(new Date(2026, 0, 1, 20))).toBe('좋은 저녁이에요');
    expect(summarize(scratchToDoc('첫 줄\n\n셋째 줄')).contentText).toBe('첫 줄\n셋째 줄');
  });
});

describe('홈 배경', () => {
  it('아는 배경만 남고, 위젯을 바꿔도 유지된다', () => {
    expect(normalizeLayout({ widgets: [], background: 'teal' }).background).toBe('teal');
    expect(normalizeLayout({ widgets: [], background: 'url(x)' }).background).toBeUndefined();
    const l = setBackground(normalizeLayout(null), 'coral');
    expect(l.background).toBe('coral');
    expect(addWidget(removeWidget(l, 'w-notes'), 'tags').background).toBe('coral');
    expect(moveWidget(l, 'w-scratch', 1).background).toBe('coral');
    expect(setBackground(l, null).background).toBeUndefined();
  });
});

describe('위젯 크기', () => {
  it('옛 wide는 두 칸, 기본 배치는 노트 m · 스크래치 s · 캡처 l', () => {
    expect(widgetSize({ id: 'a', type: 'notes', wide: true })).toBe('m');
    expect(widgetSize({ id: 'a', type: 'notes' })).toBe('s');
    expect(DEFAULT_LAYOUT.widgets.map(widgetSize)).toEqual(['m', 's', 'l']);
  });
});

describe('moveWidgetTo', () => {
  it('moves a widget to a new index', () => {
    const l = DEFAULT_LAYOUT;
    const ids = (x: typeof l) => x.widgets.map((w) => w.type);
    expect(ids(moveWidgetTo(l, l.widgets[0].id, 2))).toEqual(['scratch', 'captured', 'notes']);
    expect(ids(moveWidgetTo(l, l.widgets[2].id, 0))[0]).toBe('captured');
    expect(moveWidgetTo(l, 'nope', 1)).toBe(l);
  });
});
