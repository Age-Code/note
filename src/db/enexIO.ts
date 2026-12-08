/** ENEX 파일을 이 기기의 노트로 가져오고, 노트를 ENEX 파일로 내보낸다. */
import { db as defaultDb, type NoteDB } from './db';
import { createRepo, repo as defaultRepo } from './repo';
import { fetchMyFile, storeFile } from './files';
import { fileApi, getSession } from './server';
import { buildEnex, parseEnex, type EnexResource, type ExportNote } from '../core/enex';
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
}

const CONTROL = new RegExp('[\\u0000-\\u001f\\u007f\\u2028\\u2029]+', 'g');
const cleanTitle = (t: string) => t.replace(CONTROL, ' ').trim().slice(0, LIMITS.NOTE_TITLE_MAX);

/** 새 노트북 '<파일 이름>'(겹치면 숫자를 붙임)에 가져온다 */
export async function importEnex(xml: string, fileName: string, d: NoteDB = defaultDb): Promise<ImportResult> {
  const repo = d === defaultDb ? defaultRepo : createRepo(d);
  const notes = parseEnex(xml);
  const base = (fileName.replace(/\.enex$/i, '').trim() || '가져온 노트').slice(0, 90);
  const names = new Set((await d.notebooks.toArray()).map((n) => n.name.toLocaleLowerCase()));
  let name = base;
  for (let i = 2; names.has(name.toLocaleLowerCase()); i++) name = `${base} (${i})`;
  const nb = await repo.createNotebook(name);

  const tagGuid = new Map<string, Guid>();
  for (const t of await d.tags.toArray()) tagGuid.set(t.name.toLocaleLowerCase(), t.guid);
  const tagFor = async (raw: string): Promise<Guid | null> => {
    const n = raw.replace(/,/g, ' ').trim().slice(0, LIMITS.NAME_MAX);
    if (!n) return null;
    const key = n.toLocaleLowerCase();
    if (!tagGuid.has(key)) tagGuid.set(key, (await repo.createTag(n)).guid);
    return tagGuid.get(key)!;
  };

  let files = 0;
  for (const n of notes) {
    for (const r of n.resources) {
      if (r.data.byteLength > LIMITS.RESOURCE_SIZE_MAX) continue; // 너무 큰 첨부는 건너뛴다 (본문에는 '불러오지 못함'으로 보임)
      await storeFile(r.data.slice().buffer, r.mime, 0, d);
      files++;
    }
    const tagGuids = [...new Set((await Promise.all(n.tags.map(tagFor))).filter((g): g is Guid => !!g))].slice(0, LIMITS.NOTE_TAGS_MAX);
    const now = Date.now();
    await repo.createNote(nb.guid, {
      title: cleanTitle(n.title),
      content: n.content,
      tagGuids,
      attributes: { ...n.attributes, source: n.attributes.source ?? 'enex.import' },
      created: n.created ?? now,
      updated: n.updated ?? n.created ?? now,
    });
  }
  return { notebookGuid: nb.guid, notebookName: name, notes: notes.length, files };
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
