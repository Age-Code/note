/** 노트 인쇄 · PDF로 내보내기 (휴대폰): 편집기가 그린 본문을 HTML로 받아 expo-print로 인쇄하거나 PDF 파일로 만든다 */
import { Platform } from 'react-native';
import { requestPrintHtml } from '../editor/bridge';
import type { ToEditor } from '../editor/protocol';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function html(post: (m: ToEditor) => void, title: string, meta: string) {
  const body = await requestPrintHtml(post);
  const head = `<h1 class="sn-print-title">${esc(title || '제목 없음')}</h1>${meta ? `<div class="sn-print-meta">${esc(meta)}</div>` : ''}`;
  return body.replace('__TITLE__', () => head);
}

/** 인쇄 창 (iOS·Android 모두 여기서 'PDF로 저장'도 고를 수 있다) */
export async function printNote(post: (m: ToEditor) => void, title: string, meta = '') {
  const h = await html(post, title, meta);
  if (Platform.OS === 'web') {
    const w = window.open('', '_blank');
    if (!w) throw new Error('새 창을 열 수 없습니다.');
    w.document.write(h);
    w.document.close();
    w.onload = () => w.print();
    return;
  }
  const Print = await import('expo-print');
  await Print.printAsync({ html: h });
}

/** PDF 파일을 만들어 공유 시트로 (파일에 저장·메일·메신저) */
export async function exportPdf(post: (m: ToEditor) => void, title: string, meta = '') {
  const h = await html(post, title, meta);
  if (Platform.OS === 'web') return printNote(post, title, meta);
  const Print = await import('expo-print');
  const { File, Paths } = await import('expo-file-system');
  const Sharing = await import('expo-sharing');
  const { uri } = await Print.printToFileAsync({ html: h });
  // 파일 이름을 노트 제목으로
  const named = new File(Paths.cache, `${(title || '제목 없음').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80)}.pdf`);
  if (named.exists) named.delete();
  new File(uri).copySync(named);
  await Sharing.shareAsync(named.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: title || '노트 PDF' });
}
