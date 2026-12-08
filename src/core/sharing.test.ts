import { describe, expect, it } from 'vitest';
import { canEdit, makePatch, shareUrl } from './sharing';

describe('공유 도우미', () => {
  it('고친 본문에서 검색용 평문과 체크리스트 요약을 함께 보낸다', () => {
    const content = { type: 'doc', content: [{ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '우유' }] }] }] }] };
    expect(makePatch({ title: '  장보기 \n', content })).toMatchObject({ title: '장보기', contentText: '우유', contentLength: 2, hasTodo: true, todoDone: 1, todoTotal: 1 });
    expect(makePatch({ title: 'a' })).toEqual({ title: 'a' });
  });
  it('권한별 편집 가능 여부와 링크 주소', () => {
    expect(['owner', 'full', 'modify', 'edit'].every((r) => canEdit(r as never))).toBe(true);
    expect(canEdit('read') || canEdit('view')).toBe(false);
    expect(shareUrl('abc', 'https://x.app')).toBe('https://x.app/?share=abc');
  });
});
