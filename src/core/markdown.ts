/** 에디터 JSON → Markdown (노트 내보내기용) */
interface PMNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: PMNode[];
}

const CALLOUT_MARK: Record<string, string> = { info: 'ℹ️', tip: '💡', warn: '⚠️', danger: '⛔' };

function inline(nodes: PMNode[] = []): string {
  return nodes
    .map((n) => {
      if (n.type === 'hardBreak') return '  \n';
      if (n.type === 'noteLink') return `[[${String(n.attrs?.title || '제목 없음')}]]`;
      if (n.type === 'mention') return `@${String(n.attrs?.label ?? n.attrs?.id ?? '')}`;
      if (n.type === 'inlineMath') return `$${String(n.attrs?.latex ?? '')}$`;
      let t = n.text ?? '';
      for (const m of n.marks ?? []) {
        if (m.type === 'code') t = `\`${t}\``;
        else if (m.type === 'bold') t = `**${t}**`;
        else if (m.type === 'italic') t = `*${t}*`;
        else if (m.type === 'strike') t = `~~${t}~~`;
        else if (m.type === 'highlight') t = `==${t}==`;
        else if (m.type === 'superscript') t = `<sup>${t}</sup>`;
        else if (m.type === 'subscript') t = `<sub>${t}</sub>`;
        else if (m.type === 'link') t = `[${t}](${String(m.attrs?.href ?? '')})`;
      }
      return t;
    })
    .join('');
}

function block(n: PMNode, indent = ''): string {
  switch (n.type) {
    case 'paragraph':
      return indent + inline(n.content);
    case 'heading':
      return `${'#'.repeat(Number(n.attrs?.level ?? 1))} ${inline(n.content)}`;
    case 'blockquote':
      return (n.content ?? []).map((c) => block(c)).join('\n\n').split('\n').map((l) => `> ${l}`).join('\n');
    case 'codeBlock':
      return '```' + String(n.attrs?.language ?? '') + '\n' + inline(n.content) + '\n```';
    case 'horizontalRule':
      return '---';
    case 'pageBreak':
      return '<div style="page-break-after: always"></div>';
    case 'blockMath':
      return `$$\n${String(n.attrs?.latex ?? '')}\n$$`;
    case 'mermaid':
      return '```mermaid\n' + String(n.attrs?.code ?? '') + '\n```';
    case 'linkCard': {
      const href = String(n.attrs?.href ?? '');
      const t = String(n.attrs?.title || href).replace(/[[\]]/g, '');
      const d = String(n.attrs?.description ?? '');
      return `[${t}](${href})` + (d ? `\n> ${d}` : '');
    }
    case 'toc':
      return '';
    case 'noteTask':
      return `- [ ] ${String(n.attrs?.title || '제목 없는 작업')}`;
    case 'encrypted':
      return '🔒 (암호화된 글 — note 앱에서 풀 수 있습니다)';
    case 'callout':
      return (n.content ?? []).map((c) => block(c)).join('\n\n').split('\n').map((l, i) => (i === 0 ? `> ${CALLOUT_MARK[String(n.attrs?.kind)] ?? 'ℹ️'} ${l}` : `> ${l}`)).join('\n');
    case 'details': {
      const [sum, body] = n.content ?? [];
      return `<details>\n<summary>${inline(sum?.content)}</summary>\n\n${(body?.content ?? []).map((c) => block(c)).join('\n\n')}\n</details>`;
    }
    case 'image': {
      const name = String(n.attrs?.fileName ?? n.attrs?.alt ?? '이미지');
      const src = typeof n.attrs?.src === 'string' ? n.attrs.src : name;
      const cap = n.attrs?.caption ? `\n${indent}*${String(n.attrs.caption).replace(/[*_]/g, '\\$&')}*` : '';
      return `${indent}![${name}](${encodeURI(src)})${cap}`;
    }
    case 'attachment': {
      const name = String(n.attrs?.fileName ?? '파일');
      return `${indent}[${name}](${encodeURI(name)})`;
    }
    case 'table': {
      const rows = (n.content ?? []).map((r) => (r.content ?? []).map((c) => (c.content ?? []).map((p) => block(p)).join(' ').replace(/\|/g, '\\|').replace(/\n/g, ' ')));
      if (!rows.length) return '';
      const cols = Math.max(...rows.map((r) => r.length));
      const line = (r: string[]) => `| ${Array.from({ length: cols }, (_, i) => r[i] ?? '').join(' | ')} |`;
      return [line(rows[0]), `|${' --- |'.repeat(cols)}`, ...rows.slice(1).map(line)].join('\n');
    }
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return (n.content ?? [])
        .map((li, i) => {
          const mark = n.type === 'orderedList' ? `${i + 1}.` : n.type === 'taskList' ? `- [${li.attrs?.checked ? 'x' : ' '}]` : '-';
          const [first, ...rest] = li.content ?? [];
          const head = `${indent}${mark} ${first ? block(first).trimStart() : ''}`;
          const tail = rest.map((c) => block(c, indent + '  ')).join('\n');
          return tail ? `${head}\n${tail}` : head;
        })
        .join('\n');
    default:
      return inline(n.content);
  }
}

export function toMarkdown(title: string, doc: unknown): string {
  const body = ((doc as PMNode)?.content ?? []).map((n) => block(n)).filter((s) => s.trim() !== '').join('\n\n');
  return `# ${title || '제목 없음'}\n\n${body}\n`;
}
