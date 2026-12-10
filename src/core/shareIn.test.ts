import { describe, expect, it } from 'vitest';
import { cleanClipDoc, fileNameFromUri, findUrls, planShare, readClipMessage, sharedDoc, textBlocks, titleFromText } from './shareIn';

describe('planShare', () => {
  it('주소 하나면 본문 가져오기', () => {
    expect(planShare([{ shareType: 'url', value: 'https://example.com/a?b=1' }])).toEqual({ kind: 'clip', url: 'https://example.com/a?b=1', comment: '' });
  });
  it('제목 + 주소(유튜브 등)는 제목을 메모로', () => {
    expect(planShare([{ shareType: 'text', value: '좋은 영상\nhttps://youtu.be/xyz' }])).toEqual({ kind: 'clip', url: 'https://youtu.be/xyz', comment: '좋은 영상' });
  });
  it('메모는 줄을 살린다', () => {
    expect(planShare([{ shareType: 'text', value: '장보기\n우유,  계란 https://a.com/l' }])).toEqual({ kind: 'clip', url: 'https://a.com/l', comment: '장보기\n우유, 계란' });
  });
  it('문장 끝 괄호·마침표는 주소에서 뺀다', () => {
    expect(findUrls('여기 (https://a.com/x).')).toEqual(['https://a.com/x']);
  });
  it('주소가 여럿이거나 글이 길면 글 노트', () => {
    expect(planShare([{ shareType: 'text', value: 'https://a.com https://b.com' }]).kind).toBe('note');
    expect(planShare([{ shareType: 'text', value: `${'가'.repeat(400)} https://a.com` }]).kind).toBe('note');
  });
  it('사진·파일은 캐시 사본(contentUri)으로, 글은 함께', () => {
    const p = planShare([
      { shareType: 'image', value: 'content://x/1', mimeType: 'image/jpeg', contentUri: 'file:///cache/a.jpg', contentMimeType: 'image/jpeg', originalName: 'a.jpg' },
      { shareType: 'file', value: 'content://x/2', mimeType: 'application/pdf' },
      { shareType: 'text', value: 'https://a.com 메모' },
    ]);
    expect(p).toEqual({
      kind: 'note',
      text: 'https://a.com 메모',
      files: [
        { uri: 'file:///cache/a.jpg', mime: 'image/jpeg', name: 'a.jpg' },
        { uri: 'content://x/2', mime: 'application/pdf', name: '파일.pdf' },
      ],
    });
  });
  it('빈 것', () => {
    expect(planShare([])).toEqual({ kind: 'empty' });
    expect(planShare([{ shareType: 'text', value: '  ' }])).toEqual({ kind: 'empty' });
    expect(planShare([{ shareType: 'url', value: 'javascript:alert(1)' }])).toEqual({ kind: 'note', text: 'javascript:alert(1)', files: [] });
  });
});

describe('글 → 노트', () => {
  it('줄마다 문단, 주소는 링크', () => {
    expect(textBlocks('a https://x.com/p, b\n\nc')).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'a ' }, { type: 'text', text: 'https://x.com/p', marks: [{ type: 'link', attrs: { href: 'https://x.com/p' } }] }, { type: 'text', text: ', b' }] },
      { type: 'paragraph' },
      { type: 'paragraph', content: [{ type: 'text', text: 'c' }] },
    ]);
  });
  it('제목은 첫 줄, 주소뿐이면 사이트', () => {
    expect(titleFromText('\n 장보기 \n우유', 'x')).toBe('장보기');
    expect(titleFromText('https://www.naver.com/a', 'x')).toBe('naver.com');
    expect(titleFromText('', '사진 1')).toBe('사진 1');
  });
  it('파일 이름', () => {
    expect(fileNameFromUri('file:///c/%ED%95%9C.png', 'image/png')).toBe('한.png');
    expect(fileNameFromUri('content://media/123', 'image/jpeg')).toBe('사진.jpg');
  });
  it('사진 노드 뒤에 빈 문단', () => {
    const img = { type: 'image', attrs: { hash: 'h' } };
    expect(sharedDoc('', [img]).content).toEqual([img, { type: 'paragraph' }]);
  });
});

describe('페이지가 보낸 문서 거르기', () => {
  it('다른 첨부를 가리키는 그림·첨부, 이상한 링크, 모르는 노드를 버린다', () => {
    const doc = cleanClipDoc({
      type: 'doc',
      content: [
        { type: 'image', attrs: { hash: 'secret', mime: 'image/png' } },
        { type: 'image', attrs: { src: 'https://a.com/x.png', alt: 'x', hash: 'secret', onerror: { a: 1 } } },
        { type: 'attachment', attrs: { hash: 'secret' } },
        { type: 'evil', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hi', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }, { type: 'bold' }, { type: 'xss' }] }] }] },
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'H', marks: [{ type: 'link', attrs: { href: 'https://ok.com' } }] }] },
        { type: 'text', text: '맨 위 글은 문단 밖이라 버림' },
      ],
    });
    expect(doc).toEqual({
      type: 'doc',
      content: [
        { type: 'image', attrs: { src: 'https://a.com/x.png', alt: 'x' } },
        { type: 'paragraph', content: [{ type: 'text', text: 'hi', marks: [{ type: 'bold' }] }] },
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'H', marks: [{ type: 'link', attrs: { href: 'https://ok.com' } }] }] },
      ],
    });
  });
  it('문서가 아니면 null, 비면 빈 문단', () => {
    expect(cleanClipDoc('x')).toBeNull();
    expect(cleanClipDoc({ type: 'paragraph' })).toBeNull();
    expect(cleanClipDoc({ type: 'doc', content: [] })).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
  });
  it('너무 깊거나 많으면 멈춘다', () => {
    let n: Record<string, unknown> = { type: 'text', text: 'x' };
    for (let i = 0; i < 5000; i++) n = { type: 'blockquote', content: [n] };
    expect(() => cleanClipDoc({ type: 'doc', content: [n] })).not.toThrow();
    const many = { type: 'doc', content: Array.from({ length: 70_000 }, () => ({ type: 'paragraph' })) };
    expect(cleanClipDoc(many)).toBeNull();
  });
  it('메시지 읽기', () => {
    expect(readClipMessage('not json')).toBeUndefined();
    expect(readClipMessage(JSON.stringify({ type: 'other' }))).toBeUndefined();
    expect(readClipMessage(JSON.stringify({ type: 'noteClip', ok: false }))).toBeNull();
    expect(readClipMessage(JSON.stringify({ type: 'noteClip', ok: true, title: ' T ', doc: { type: 'doc', content: [{ type: 'paragraph' }] } }))).toEqual({ title: 'T', doc: { type: 'doc', content: [{ type: 'paragraph' }] } });
  });
});
