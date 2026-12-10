/**
 * 문서 스캔 (명세 ⑤ 휴대폰 '문서 스캔', 계획서 5단계):
 * 카메라로 한 장씩 찍고(찍은 뒤 자르기 화면에서 문서 테두리에 맞춤) 여러 장을 한 노트로 만든다.
 * 서버에 AI가 켜져 있으면 사진을 바로 올려 글자를 읽고(6단계 글자 인식), 노트 아래에 '인식한 글'로 붙이고 검색에도 넣는다.
 *
 * 추정: 테두리 자동 인식·원근 보정을 하는 전용 스캐너는 개발 빌드용 네이티브 모듈이 필요해서,
 * Expo Go에서도 되는 카메라 + 자르기로 시작했다.
 */
import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { base64ToBytes } from '@core/enex';
import { checkFileSize } from '@core/files';
import type { Note } from '@core/types';
import type { InsertNode } from '../editor/protocol';
import { aiApi, refreshAi, rememberAiText } from './ai';
import { getSession, uploadFileNow } from './server';
import { createNote, get, storeFile, updateNoteContent, updateNoteTitle } from './store';
import { sheet, toast } from '../ui/dialogs';

const pad = (n: number) => String(n).padStart(2, '0');
export const scanTitle = (d = new Date()) => `스캔 ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** 한 장 찍기 (취소하면 null) */
async function shoot(page: number): Promise<InsertNode | null> {
  if (Platform.OS !== 'web') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error('카메라 권한이 없습니다. 설정에서 허용하세요.');
  }
  const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8, base64: true, allowsEditing: true, exif: false });
  if (r.canceled || !r.assets[0]) return null;
  const a = r.assets[0];
  const bytes = a.base64 ? base64ToBytes(a.base64) : new Uint8Array(await (await fetch(a.uri)).arrayBuffer());
  const tooBig = checkFileSize(bytes.byteLength);
  if (tooBig) throw new Error(tooBig);
  const mime = a.mimeType ?? 'image/jpeg';
  const hash = storeFile(bytes, mime);
  return { type: 'image', attrs: { hash, mime, size: bytes.byteLength, fileName: `스캔 ${page}쪽.${mime.endsWith('png') ? 'png' : 'jpg'}`, width: a.width ?? null, height: a.height ?? null } };
}

/** 다음 장을 찍을지 묻는다. 메뉴를 그냥 닫으면 끝내기 */
function askMore(count: number): Promise<'more' | 'done'> {
  return new Promise((resolve) => {
    void sheet(
      [
        { label: `다음 장 찍기 (${count + 1}쪽)`, onPress: () => resolve('more') },
        { label: `${count}장으로 노트 만들기`, onPress: () => resolve('done') },
      ],
      `${count}장 찍었습니다`,
    ).then(() => setTimeout(() => resolve('done'), 800));
  });
}

/** 스캔한 사진으로 노트를 만든다 (한 장도 안 찍으면 null) */
export async function scanDocument(notebookGuid?: string): Promise<Note | null> {
  const pages: InsertNode[] = [];
  for (;;) {
    const p = await shoot(pages.length + 1);
    if (!p) break;
    pages.push(p);
    if ((await askMore(pages.length)) === 'done') break;
  }
  if (!pages.length) return null;
  const content = { type: 'doc', content: [...pages.map((p) => ({ type: p.type, attrs: p.attrs })), { type: 'paragraph' }] };
  const note = createNote(notebookGuid, { title: scanTitle(), content, attributes: { source: 'mobile.scan' } });
  void recognizePages(note.guid, pages.flatMap((p) => ('hash' in p.attrs ? [p.attrs.hash] : [])));
  return note;
}

/** AI가 켜져 있으면 글자를 읽어 노트 끝에 붙인다. 꺼져 있거나 오프라인이면 조용히 넘어간다 */
async function recognizePages(guid: string, hashes: string[]) {
  if (!getSession()) return;
  const status = await refreshAi(true);
  if (!status?.enabled) return;
  toast('사진의 글자를 읽는 중입니다…');
  const texts: string[] = [];
  try {
    for (const h of hashes) {
      await uploadFileNow(h);
      const r = await aiApi.recognize(h);
      rememberAiText(r);
      if (r.text.trim()) texts.push(r.text.trim());
    }
  } catch (e) {
    toast(`글자를 읽지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  const note = get('note', guid);
  if (!note || !note.active || !texts.length) return;
  const doc = note.content as { type: string; content?: unknown[] };
  const paras = texts.flatMap((t, i) => [
    ...(texts.length > 1 ? [{ type: 'paragraph', content: [{ type: 'text', marks: [{ type: 'bold' }], text: `${i + 1}쪽` }] }] : []),
    ...t.split(/\n+/).filter((l) => l.trim()).map((l) => ({ type: 'paragraph', content: [{ type: 'text', text: l }] })),
  ]);
  const body = (doc.content ?? []).filter((n, i, arr) => !(i === arr.length - 1 && (n as { type?: string; content?: unknown[] }).type === 'paragraph' && !(n as { content?: unknown[] }).content?.length));
  updateNoteContent(guid, { ...doc, content: [...body, { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: '인식한 글' }] }, ...paras] });
  // 제목을 안 고쳤으면 첫 줄로
  const first = texts[0].split('\n').find((l) => l.trim())?.trim();
  if (first && get('note', guid)?.title === note.title && /^스캔 \d{4}-/.test(note.title)) updateNoteTitle(guid, first.slice(0, 60));
  toast('인식한 글을 노트에 넣었습니다.');
}
