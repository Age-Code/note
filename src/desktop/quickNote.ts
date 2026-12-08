/** 빠른 메모의 글을 노트로: 첫 줄은 제목(따로 안 적었으면), 나머지 줄은 문단 */
import { LIMITS } from '../core/limits';

export function quickNoteParts(titleInput: string, body: string): { title: string; content: unknown } | null {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  while (lines.length && !lines[0].trim()) lines.shift();
  let title = titleInput.trim();
  if (!title && !lines.length) return null;
  if (!title) title = lines[0].trim();
  title = title.slice(0, LIMITS.NOTE_TITLE_MAX);
  const content = {
    type: 'doc',
    content: lines.length ? lines.map((l) => (l ? { type: 'paragraph', content: [{ type: 'text', text: l }] } : { type: 'paragraph' })) : [{ type: 'paragraph' }],
  };
  return { title, content };
}
