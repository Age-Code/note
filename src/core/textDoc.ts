/**
 * 간단한 마크다운 글 → 편집기 JSON (AI 비서 답을 노트로 저장할 때). 서버 mcp.py text_to_nodes와 같은 규칙:
 * '# 제목', '- 목록', '1. 번호', '- [ ] 할 일', 나머지는 문단. **굵게**는 굵은 글씨로.
 */
type Node = { type: string; attrs?: Record<string, unknown>; content?: Node[]; text?: string; marks?: { type: string }[] };

function inline(t: string): Node[] {
  const out: Node[] = [];
  const re = /\*\*([^*]+)\*\*/g;
  let last = 0;
  for (let m = re.exec(t); m; m = re.exec(t)) {
    if (m.index > last) out.push({ type: 'text', text: t.slice(last, m.index) });
    out.push({ type: 'text', text: m[1], marks: [{ type: 'bold' }] });
    last = m.index + m[0].length;
  }
  if (last < t.length) out.push({ type: 'text', text: t.slice(last) });
  return out;
}

const para = (t: string): Node => (t ? { type: 'paragraph', content: inline(t) } : { type: 'paragraph' });

export function textToDoc(text: string): { type: 'doc'; content: Node[] } {
  const blocks: Node[] = [];
  const push = (kind: string, item: Node) => {
    const last = blocks[blocks.length - 1];
    if (last?.type === kind) last.content!.push(item);
    else blocks.push({ type: kind, content: [item] });
  };
  for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^(#{1,3})\s+(.+)$/))) blocks.push({ type: 'heading', attrs: { level: m[1].length }, content: inline(m[2]) });
    else if ((m = line.match(/^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/))) push('taskList', { type: 'taskItem', attrs: { checked: m[1] !== ' ' }, content: [para(m[2])] });
    else if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) push('bulletList', { type: 'listItem', content: [para(m[1])] });
    else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) push('orderedList', { type: 'listItem', content: [para(m[1])] });
    else blocks.push(para(line));
  }
  while (blocks.length && blocks[blocks.length - 1].type === 'paragraph' && !blocks[blocks.length - 1].content) blocks.pop();
  return { type: 'doc', content: blocks.length ? blocks : [{ type: 'paragraph' }] };
}
