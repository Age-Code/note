/** ENEX 파일을 이 기기의 노트로 가져오고, 노트를 ENEX 파일로 내보낸다. */
import { db as defaultDb, type NoteDB } from './db';
import { createRepo, repo as defaultRepo } from './repo';
import { fetchMyFile, storeFile } from './files';
import { fileApi, getSession } from './server';
import { EnexError, buildEnex, bySortWeight, fillTaskGroups, parseEnex, type EnexResource, type ExportNote, type PMNode } from '../core/enex';
import { newGuid } from '../core/id';
import { collectResources } from '../core/files';
import { LIMITS } from '../core/limits';
import type { Guid } from '../core/types';
import { isDesktop } from '../desktop/platform';
import { saveFileAs } from '../desktop/bridge';

export interface ImportResult {
  notebookGuid: Guid;
  notebookName: string;
  notes: number;
  files: number;
  tasks: number;
  /** 한도(파일 하나 25 MB)를 넘어 건너뛴 첨부 수 */
  skippedFiles: number;
  /** XML이 깨져 건너뛴 노트 수 */
  skippedNotes: number;
}

const CONTROL = new RegExp('[\\u0000-\\u001f\\u007f\\u2028\\u2029]+', 'g');
const cleanTitle = (t: string) => t.replace(CONTROL, ' ').trim().slice(0, LIMITS.NOTE_TITLE_MAX);

/**
 * ENEX 글을 조각(chunk)으로 받아 노트 하나씩(<note>…</note>) 내놓는다.
 * Evernote는 노트북 하나를 수백 MB 파일로 내보내기도 해서, 파일 전체를 한 번에 읽어 XML로 풀면 탭이 멈춘다.
 * 노트 하나 크기만큼만 메모리를 쓴다. 본문은 CDATA, 제목 등은 &lt; 로 적히므로 '</note>'가 노트 안에 그대로 나올 수 없다.
 */
export async function* enexNoteChunks(chunks: AsyncIterable<string> | Iterable<string>): AsyncGenerator<string> {
  let buf = '';
  // '</note>'가 아직 안 나온 조각은 이어 붙이지 않고 모아 둔다. 큰 첨부가 든 노트를 조각마다 buf += c 하고
  // indexOf로 찾으면 매번 문자열 전체를 다시 펴서(60 MB 노트에 18초) 제곱 시간이 된다. 이제 노트 하나에 한 번만 합친다.
  const parts: string[] = [];
  let tail = '';
  let header = false;
  for await (const c of chunks) {
    if (!header) {
      buf += c;
      if (buf.includes('<en-export')) header = true;
      else if (buf.length > 64 * 1024 || /<(?:html|body)\b/i.test(buf)) throw new EnexError('ENEX 파일이 아닙니다 (en-export 요소가 없음).');
      else continue;
    } else {
      // 조각 경계에 걸친 '</note>'도 찾도록 앞 조각의 끝 6글자를 붙여 본다
      const seen = tail + c;
      tail = seen.slice(-6);
      parts.push(c);
      if (!seen.includes('</note>')) continue;
      buf += parts.join('');
      parts.length = 0;
    }
    for (;;) {
      const end = buf.indexOf('</note>');
      if (end < 0) break;
      const startAt = buf.lastIndexOf('<note>', end);
      const stop = end + 7;
      if (startAt >= 0) yield buf.slice(startAt, stop);
      buf = buf.slice(stop);
    }
    // 노트 밖 글(머리말 등)은 버린다. 다음 <note> 앞부분이 걸칠 수 있어 끝 몇 글자는 남긴다
    const open = buf.indexOf('<note>');
    if (open > 0) buf = buf.slice(open);
    else if (open < 0 && buf.length > 16) buf = buf.slice(-16);
    tail = buf.slice(-6);
  }
  if (!header) throw new EnexError('ENEX 파일이 아닙니다 (en-export 요소가 없음).');
}

/** 파일을 글 조각으로 (브라우저: 스트림, 스트림이 없으면 한 번에) */
async function* fileText(file: Blob): AsyncGenerator<string> {
  if (typeof file.stream !== 'function' || typeof TextDecoderStream === 'undefined') {
    yield await file.text();
    return;
  }
  const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    yield value;
  }
}

/** 나눠 내보낸 파일 이름('노트북 (2).enex', '노트북_2.enex')에서 노트북 이름 */
export function enexBaseName(fileName: string): string {
  return fileName.replace(/\.enex$/i, '').trim();
}
export function enexPartBase(fileName: string): string {
  return enexBaseName(fileName).replace(/(?:\s*\(\d+\)|[_-]\d{1,3})$/, '').trim();
}

/**
 * 편집기는 문서가 문단으로 끝나지 않으면 빈 문단을 붙인다(Tiptap trailingNode).
 * 미리 붙여 두어야 가져온 노트를 처음 열 때 '고친 날짜'가 지금으로 바뀌지 않는다.
 */
export function withTrailingParagraph(doc: PMNode): PMNode {
  const c = doc.content ?? [];
  return c.length && c[c.length - 1].type === 'paragraph' ? doc : { ...doc, content: [...c, { type: 'paragraph' }] };
}

export interface ImportTarget { guid: Guid; name: string }

/**
 * ENEX → 노트. 노트북: target이 있으면 거기에, 없으면 새 노트북 '<파일 이름>'(겹치면 숫자를 붙임).
 * 노트·태그·첨부·만든 날짜·고친 날짜·리마인더, Evernote 작업(<task>)까지 옮긴다.
 */
export async function importEnexChunks(chunks: AsyncIterable<string> | Iterable<string>, fileName: string, d: NoteDB = defaultDb, target?: ImportTarget): Promise<ImportResult> {
  const repo = d === defaultDb ? defaultRepo : createRepo(d);
  const notes = enexNoteChunks(chunks);
  // 첫 노트를 읽어 ENEX가 맞는지 본 뒤에 노트북을 만든다 (잘못 고른 파일로 빈 노트북이 생기지 않게)
  const first = await notes.next();

  let nb = target;
  if (!nb) {
    const base = (enexBaseName(fileName) || '가져온 노트').slice(0, 90);
    const names = new Set((await d.notebooks.toArray()).map((n) => n.name.toLocaleLowerCase()));
    let name = base;
    for (let i = 2; names.has(name.toLocaleLowerCase()); i++) name = `${base} (${i})`;
    const created = await repo.createNotebook(name);
    nb = { guid: created.guid, name };
  }

  const tagGuid = new Map<string, Guid>();
  for (const t of await d.tags.toArray()) tagGuid.set(t.name.toLocaleLowerCase(), t.guid);
  const tagFor = async (raw: string): Promise<Guid | null> => {
    const n = raw.replace(/,/g, ' ').trim().slice(0, LIMITS.NAME_MAX);
    if (!n) return null;
    const key = n.toLocaleLowerCase();
    if (!tagGuid.has(key)) tagGuid.set(key, (await repo.createTag(n)).guid);
    return tagGuid.get(key)!;
  };

  const out: ImportResult = { notebookGuid: nb.guid, notebookName: nb.name, notes: 0, files: 0, tasks: 0, skippedFiles: 0, skippedNotes: 0 };
  const one = async (xml: string) => {
    let parsed;
    try {
      parsed = parseEnex(`<en-export>${xml}</en-export>`);
    } catch (e) {
      // 노트 하나가 깨졌으면 그 노트만 건너뛰고 나머지는 계속 가져온다
      if (!(e instanceof EnexError)) throw e;
      out.skippedNotes++;
      return;
    }
    for (const n of parsed) {
      for (const r of n.resources) {
        if (r.data.byteLength > LIMITS.RESOURCE_SIZE_MAX) { out.skippedFiles++; continue; } // 본문에는 '불러오지 못함'으로 보인다
        await storeFile(r.data.slice().buffer, r.mime, 0, d);
        out.files++;
      }
      // 태그는 하나씩: 같은 이름이 대소문자만 달리 두 번 있으면 동시에 만들다 겹친다
      const tagGuids: Guid[] = [];
      for (const raw of n.tags) {
        const g = await tagFor(raw);
        if (g && !tagGuids.includes(g)) tagGuids.push(g);
      }
      tagGuids.splice(LIMITS.NOTE_TAGS_MAX);
      const now = Date.now();
      const noteGuid = newGuid();
      // 작업: 묶음마다 sortWeight 순서로 작업을 만들고, 본문 자리에 작업 줄을 넣는다
      const lines = new Map<string, PMNode[]>();
      const orphans: PMNode[] = [];
      const tasks = [...n.tasks].sort(bySortWeight);
      for (const [i, t] of tasks.entries()) {
        const task = await repo.createTask({
          title: t.title, noteGuid, due: t.due ?? null, dueAllDay: t.dueAllDay, flagged: t.flagged, remindAt: t.remindAt ?? null,
          completed: t.done ? t.completed ?? now : null, order: i, created: t.created ?? now, updated: t.updated ?? t.created ?? now,
        });
        const line: PMNode = { type: 'noteTask', attrs: { guid: task.guid, title: task.title } };
        if (t.group) lines.set(t.group, [...(lines.get(t.group) ?? []), line]);
        else orphans.push(line);
        out.tasks++;
      }
      await repo.createNote(nb!.guid, {
        guid: noteGuid,
        title: cleanTitle(n.title),
        content: withTrailingParagraph(fillTaskGroups(n.content, lines, orphans)),
        tagGuids,
        attributes: { ...n.attributes, source: n.attributes.source ?? 'enex.import' },
        created: n.created ?? now,
        updated: n.updated ?? n.created ?? now,
      });
      out.notes++;
    }
  };
  // 여러 노트를 한 번에 저장한다. 노트·첨부마다 따로 쓰면 그때마다 화면이 노트 전체를 다시 읽어, 큰 노트북일수록 점점 느려진다
  let group: string[] = [];
  let groupSize = 0;
  const flushGroup = async () => {
    const list = group;
    group = [];
    groupSize = 0;
    if (list.length) await d.transaction('rw', [d.notes, d.tags, d.tasks, d.files, d.prefs], async () => { for (const xml of list) await one(xml); });
  };
  const add = async (xml: string) => {
    group.push(xml);
    groupSize += xml.length;
    if (group.length >= 25 || groupSize >= 4_000_000) await flushGroup();
  };
  if (!first.done) await add(first.value);
  for await (const xml of notes) await add(xml);
  await flushGroup();
  return out;
}

/** ENEX 글 전체 → 노트 (작은 파일·테스트용) */
export const importEnex = (xml: string, fileName: string, d: NoteDB = defaultDb, target?: ImportTarget) => importEnexChunks([xml], fileName, d, target);

/** ENEX 파일 → 노트 (스트림으로 조금씩 읽는다) */
export const importEnexFile = (file: File, d: NoteDB = defaultDb, target?: ImportTarget) => importEnexChunks(fileText(file), file.name, d, target);

/**
 * 화면에서 여러 파일 가져오기. Evernote가 큰 노트북을 여러 파일로 나눠 내보낸 경우('이름 (2).enex' 등)
 * 같은 번에 고른 조각들은 노트북 하나로 모은다. 결과마다 알림 글을 돌려준다.
 */
export async function importEnexFiles(files: File[], onStart: (name: string) => void): Promise<ImportResult[]> {
  const groups = new Map<string, File[]>();
  for (const f of files) {
    const key = enexPartBase(f.name).toLocaleLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const results: ImportResult[] = [];
  for (const group of groups.values()) {
    // 조각이 여럿이면 번호 없는 이름으로 노트북을 만든다
    group.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    let target: ImportTarget | undefined;
    let sum: ImportResult | undefined;
    for (const f of group) {
      onStart(f.name);
      const r = group.length > 1 && !target
        ? await importEnexChunks(fileText(f), `${enexPartBase(f.name) || enexBaseName(f.name)}.enex`)
        : await importEnexFile(f, defaultDb, target);
      target = { guid: r.notebookGuid, name: r.notebookName };
      sum = sum ? { ...sum, notes: sum.notes + r.notes, files: sum.files + r.files, tasks: sum.tasks + r.tasks, skippedFiles: sum.skippedFiles + r.skippedFiles, skippedNotes: sum.skippedNotes + r.skippedNotes } : r;
    }
    if (sum) results.push(sum);
  }
  return results;
}

/** 가져오기 결과 알림 글 */
export function importMessage(r: ImportResult): string {
  const k = (n: number) => n.toLocaleString('ko-KR');
  const extra = [r.files && `첨부 ${k(r.files)}개`, r.tasks && `작업 ${k(r.tasks)}개`].filter(Boolean).join(', ');
  const skipped = (r.skippedFiles ? ` 25 MB가 넘는 첨부 ${k(r.skippedFiles)}개는 건너뛰었습니다.` : '') + (r.skippedNotes ? ` 파일이 깨진 노트 ${k(r.skippedNotes)}개는 건너뛰었습니다.` : '');
  return `노트 ${k(r.notes)}개${extra ? `와 ${extra}` : ''}를 '${r.notebookName}' 노트북으로 가져왔습니다.${skipped}`;
}

/** 노트들을 ENEX 문자열로 (첨부 포함). 이 기기에 없는 첨부는 서버에서 받아 온다. */
export async function notesToEnex(guids: Guid[], d: NoteDB = defaultDb): Promise<string> {
  const tags = new Map((await d.tags.toArray()).map((t) => [t.guid, t.name]));
  const out: ExportNote[] = [];
  const api = getSession() ? fileApi : null;
  for (const g of guids) {
    const n = await d.notes.get(g);
    if (!n) continue;
    const resources: EnexResource[] = [];
    for (const r of n.resources ?? collectResources(n.content)) {
      const f = await fetchMyFile(r.hash, api, d).catch(() => null);
      if (f) resources.push({ hash: r.hash, mime: f.mime || r.mime, data: new Uint8Array(f.data), fileName: r.fileName, width: r.width, height: r.height });
    }
    out.push({ title: n.title, created: n.created, updated: n.updated, tags: n.tagGuids.map((t) => tags.get(t)).filter((t): t is string => !!t), attributes: n.attributes, content: n.content, resources });
  }
  return buildEnex(out);
}

/** 파일로 내려받기. 문서에 붙인 링크를 눌러야 어느 브라우저에서나 파일 이름이 지켜진다. */
export function saveBlob(name: string, blob: Blob) {
  // 데스크톱 앱 창은 브라우저처럼 내려받지 못해서 저장 위치를 묻고 바로 쓴다
  if (isDesktop) return void saveFileAs(name, blob).catch((e) => console.error('파일 저장 실패', e));
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name, rel: 'noopener' });
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const saveText = (name: string, text: string, type: string) => saveBlob(name, new Blob([text], { type }));

const safeName = (s: string) => s.replace(/[\\/:*?"<>|]/g, '_').slice(0, 100) || 'note';

/** 화면에서: 노트들을 .enex 파일로 내려받기 */
export async function exportNotesToEnex(guids: Guid[], fileBase: string): Promise<number> {
  const xml = await notesToEnex(guids);
  saveText(`${safeName(fileBase)}.enex`, xml, 'application/enex+xml;charset=utf-8');
  return guids.length;
}
