/**
 * Word(.docx) 파일 만들기 — 라이브러리 없이 필요한 만큼만 (문단·제목·목록·인용·사진·쪽 나눔).
 * 일기 여행기 내보내기에 쓴다. 노트 문서(Tiptap JSON) → 블록(docBlocks) → buildDocx.
 */
import { zipSync, strToU8 } from 'fflate';
import { IMAGE_NODE } from './files';

export interface Run { text: string; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean }
export type DocxBlock =
  | { kind: 'title' | 'h1' | 'h2' | 'h3' | 'p' | 'meta' | 'quote' | 'code'; runs: Run[] }
  | { kind: 'item'; runs: Run[]; level: number; mark: string }
  | { kind: 'image'; hash: string; data?: Uint8Array; mime?: string; width?: number | null; height?: number | null; caption?: string }
  | { kind: 'pagebreak' }
  | { kind: 'rule' };

interface PM { type?: string; text?: string; attrs?: Record<string, any>; marks?: { type: string }[]; content?: PM[] }

function runsOf(n: PM | undefined): Run[] {
  const out: Run[] = [];
  const walk = (x: PM) => {
    if (x.type === 'text' && x.text) {
      const m = new Set((x.marks ?? []).map((k) => k.type));
      out.push({ text: x.text, bold: m.has('bold') || undefined, italic: m.has('italic') || undefined, underline: m.has('underline') || undefined, strike: m.has('strike') || undefined });
    } else if (x.type === 'hardBreak') out.push({ text: '\n' });
    else if (x.type === 'mention' || x.type === 'noteLink') out.push({ text: String(x.attrs?.label ?? x.attrs?.title ?? '') });
    else (x.content ?? []).forEach(walk);
  };
  (n?.content ?? []).forEach(walk);
  return out;
}

/** 글 줄 사이에 섞인 그림 (목록 항목·인용·표 칸 안의 사진도 빠뜨리지 않게) */
const imagesIn = (n: PM | undefined): PM[] => (!n ? [] : n.type === IMAGE_NODE ? [n] : (n.content ?? []).flatMap(imagesIn));

const plain = (n: PM): string => (n.type === 'text' ? n.text ?? '' : (n.content ?? []).map(plain).join(''));

/** 노트 문서 → 블록 (그림은 hash만, 내용은 부르는 쪽이 채운다) */
export function docBlocks(doc: unknown): DocxBlock[] {
  const out: DocxBlock[] = [];
  const block = (n: PM, level = 0) => {
    switch (n.type) {
      case 'paragraph': {
        const imgs = (n.content ?? []).filter((c) => c.type === IMAGE_NODE);
        const runs = runsOf({ content: (n.content ?? []).filter((c) => c.type !== IMAGE_NODE) });
        if (runs.length || !imgs.length) out.push({ kind: 'p', runs });
        imgs.forEach((i) => block(i));
        return;
      }
      case 'heading':
        out.push({ kind: (n.attrs?.level ?? 1) <= 1 ? 'h1' : (n.attrs?.level === 2 ? 'h2' : 'h3'), runs: runsOf(n) });
        return;
      case 'blockquote': case 'callout':
        for (const c of n.content ?? []) {
          const runs = runsOf(c.type === 'paragraph' ? c : { content: [c] });
          const imgs = imagesIn(c);
          if (runs.length || !imgs.length) out.push({ kind: 'quote', runs });
          imgs.forEach((i) => block(i));
        }
        return;
      case 'codeBlock':
        out.push({ kind: 'code', runs: [{ text: plain(n) }] });
        return;
      case 'bulletList': case 'orderedList': case 'taskList': {
        let i = Number(n.attrs?.start ?? 1);
        for (const item of n.content ?? []) {
          const mark = n.type === 'orderedList' ? `${i++}.` : n.type === 'taskList' ? (item.attrs?.checked ? '☑' : '☐') : '•';
          const [first, ...rest] = item.content ?? [];
          out.push({ kind: 'item', level, mark, runs: first ? runsOf(first) : [] });
          imagesIn(first).forEach((i) => block(i));
          for (const r of rest) {
            if (r.type === 'bulletList' || r.type === 'orderedList' || r.type === 'taskList') block(r, level + 1);
            else {
              const runs = runsOf(r);
              const imgs = imagesIn(r);
              if (runs.length || !imgs.length) out.push({ kind: 'item', level: level + 1, mark: '', runs });
              imgs.forEach((i) => block(i));
            }
          }
        }
        return;
      }
      case 'table':
        for (const row of n.content ?? []) {
          out.push({ kind: 'p', runs: [{ text: (row.content ?? []).map((cell) => plain(cell).trim()).join(' | ') }] });
          imagesIn(row).forEach((i) => block(i));
        }
        return;
      case 'horizontalRule':
        out.push({ kind: 'rule' });
        return;
      case IMAGE_NODE:
        if (typeof n.attrs?.hash === 'string') out.push({ kind: 'image', hash: n.attrs.hash, mime: n.attrs.mime, width: n.attrs.width, height: n.attrs.height, caption: n.attrs.caption || undefined });
        return;
      case 'details': case 'detailsContent': case 'detailsSummary':
        (n.content ?? []).forEach((c) => block(c, level));
        return;
      default: {
        const t = plain(n).trim();
        if (t) out.push({ kind: 'p', runs: [{ text: t }] });
        imagesIn(n).forEach((i) => block(i));
      }
    }
  };
  for (const n of ((doc as PM)?.content ?? [])) block(n);
  // 끝의 빈 문단은 뺀다
  while (out.length && out[out.length - 1].kind === 'p' && !(out[out.length - 1] as { runs: Run[] }).runs.some((r) => r.text.trim())) out.pop();
  return out;
}

const xml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
  // XML에 넣을 수 없는 제어 문자는 뺀다
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  // 짝이 없는 서로게이트(잘린 이모지)도 XML에 넣을 수 없다
  .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');

function runXml(r: Run): string {
  // 순서는 OOXML이 정한 대로 (b, i, strike, u). 어기면 Word가 '읽을 수 없는 내용'이라며 복구를 묻는다
  const pr = `${r.bold ? '<w:b/>' : ''}${r.italic ? '<w:i/>' : ''}${r.strike ? '<w:strike/>' : ''}${r.underline ? '<w:u w:val="single"/>' : ''}`;
  return r.text.split('\n').map((t, i) => `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${xml(t)}</w:t></w:r>`).join('');
}

const STYLE: Record<string, string> = { title: 'Title', h1: 'Heading1', h2: 'Heading2', h3: 'Heading3', meta: 'Meta', quote: 'Quote', code: 'Code' };
const EMU = 9525; // 1px(96dpi)
const MAX_W = 6 * 914400; // 본문 폭 6인치

export function buildDocx(title: string, blocks: DocxBlock[]): Uint8Array {
  const media: { name: string; data: Uint8Array; rid: string }[] = [];
  let pic = 0;
  const body = blocks.map((b) => {
    switch (b.kind) {
      case 'pagebreak': return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
      case 'rule': return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="CCCCCC"/></w:pBdr></w:pPr></w:p>';
      case 'item': return `<w:p><w:pPr><w:ind w:left="${360 + b.level * 360}" w:hanging="300"/></w:pPr>${runXml({ text: b.mark ? `${b.mark} ` : '' })}${b.runs.map((r) => runXml(r)).join('')}</w:p>`;
      case 'image': {
        if (!b.data || !b.mime || !/^image\/(png|jpeg)$/.test(b.mime)) return '';
        pic++;
        const rid = `rIdImg${pic}`;
        const ext = b.mime === 'image/png' ? 'png' : 'jpeg';
        media.push({ name: `image${pic}.${ext}`, data: b.data, rid });
        let w = (b.width || 800) * EMU;
        let h = (b.height || 600) * EMU;
        if (w > MAX_W) { h = Math.round((h * MAX_W) / w); w = MAX_W; }
        const draw = `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${w}" cy="${h}"/><wp:docPr id="${pic}" name="사진 ${pic}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${pic}" name="image${pic}.${ext}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
        return `<w:p><w:pPr><w:jc w:val="center"/></w:pPr>${draw}</w:p>${b.caption ? `<w:p><w:pPr><w:pStyle w:val="Meta"/><w:jc w:val="center"/></w:pPr>${runXml({ text: b.caption })}</w:p>` : ''}`;
      }
      default: {
        const style = STYLE[b.kind];
        return `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}${b.runs.map((r) => runXml(r)).join('')}</w:p>`;
      }
    }
  }).join('');

  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1304" w:bottom="1440" w:left="1304" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const font = '<w:rFonts w:ascii="Malgun Gothic" w:hAnsi="Malgun Gothic" w:eastAsia="맑은 고딕" w:cs="Malgun Gothic"/>';
  const style = (id: string, name: string, ppr: string, rpr: string) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr>${ppr}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr>${font}<w:sz w:val="22"/><w:lang w:val="ko-KR" w:eastAsia="ko-KR"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
    + style('Title', 'Title', '<w:spacing w:after="240"/>', '<w:b/><w:sz w:val="40"/>')
    + style('Heading1', 'heading 1', '<w:keepNext/><w:spacing w:before="360" w:after="60"/><w:outlineLvl w:val="0"/>', '<w:b/><w:sz w:val="32"/>')
    + style('Heading2', 'heading 2', '<w:keepNext/><w:spacing w:before="240" w:after="60"/><w:outlineLvl w:val="1"/>', '<w:b/><w:sz w:val="26"/>')
    + style('Heading3', 'heading 3', '<w:keepNext/><w:spacing w:before="200" w:after="40"/><w:outlineLvl w:val="2"/>', '<w:b/><w:sz w:val="23"/>')
    + style('Meta', 'Meta', '<w:spacing w:after="160"/>', '<w:color w:val="777777"/><w:sz w:val="18"/>')
    + style('Quote', 'Quote', '<w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="DDDDDD"/></w:pBdr><w:ind w:left="400"/>', '<w:color w:val="555555"/>')
    + style('Code', 'Code', '<w:shd w:val="clear" w:color="auto" w:fill="F3F3F3"/>', '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="19"/>')
    + '</w:styles>';
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${media.map((m) => `<Relationship Id="${m.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.name}"/>`).join('')}</Relationships>`;
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`),
    'docProps/core.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(title)}</dc:title><dc:creator>note</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`),
    'word/document.xml': strToU8(doc),
    'word/styles.xml': strToU8(styles),
    'word/_rels/document.xml.rels': strToU8(rels),
  };
  for (const m of media) files[`word/media/${m.name}`] = m.data;
  return zipSync(files, { level: 6 });
}
