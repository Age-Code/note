/**
 * 첨부 아래 AI 도구: 사진·PDF '글자 인식'(OCR), 녹음 '받아쓰기'.
 * 뽑은 글은 서버에 남아 검색에 쓰이고(같은 파일은 다시 돈을 쓰지 않음), 원하면 본문에 넣을 수 있다.
 */
import type { ReactNodeViewProps } from '@tiptap/react';
import { Copy, FileSearch, Loader2, Mic, Plus, Sparkles, X } from 'lucide-react';
import { useState } from 'react';
import { aiApi } from '../../db/server';
import { useAi } from './AiContext';

const OCR_MIME = /^(image\/(png|jpeg|gif|webp)|application\/pdf)$/;

export function canAiFile(mime: string | null | undefined): 'ocr' | 'audio' | null {
  if (!mime) return null;
  if (OCR_MIME.test(mime)) return 'ocr';
  if (mime.startsWith('audio/') || mime === 'video/webm') return 'audio';
  return null;
}

export function AiFileTools({ props, hash, mime }: { props: ReactNodeViewProps; hash: string | null; mime: string | null }) {
  const { on, status, texts, addText } = useAi();
  const enabled = on.ocr;
  const kind = canAiFile(mime);
  const known = hash ? texts.get(hash) : undefined;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summing, setSumming] = useState(false);
  if (!hash || !kind || !props.editor.isEditable) return null;
  if (kind === 'ocr' ? !enabled : !status?.transcribe || !on.dictation) return null;

  const run = async () => {
    setOpen(true);
    if (known) return;
    setBusy(true);
    setError(null);
    try {
      addText(await (kind === 'ocr' ? aiApi.recognize(hash) : aiApi.transcribe(hash)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const text = known?.text ?? '';
  /** 받아쓴 글을 회의록(요약·결정·할 일)으로 정리해 녹음 바로 아래에 넣는다 */
  const meeting = async () => {
    setSumming(true);
    setError(null);
    try {
      const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
      const r = await aiApi.edit('meeting', { html: esc.split(/\n+/).map((l) => `<p>${l}</p>`).join('') });
      const pos = props.getPos();
      if (r.html && typeof pos === 'number') props.editor.chain().focus().insertContentAt(pos + props.node.nodeSize, r.html).run();
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSumming(false);
    }
  };
  const insert = () => {
    const pos = props.getPos();
    if (typeof pos !== 'number') return;
    const paras = text.split(/\n+/).map((l) => l.trim()).filter(Boolean).map((l) => ({ type: 'paragraph', content: [{ type: 'text', text: l }] }));
    if (paras.length) props.editor.chain().focus().insertContentAt(pos + props.node.nodeSize, paras).run();
    setOpen(false);
  };

  const label = kind === 'ocr' ? (known ? '인식한 글자' : '글자 인식') : known ? '받아쓴 글' : '받아쓰기';
  return (
    <div className="sn-ai-file" contentEditable={false}>
      {!open && (
        <button type="button" onClick={run} className="sn-ai-file-btn" title={kind === 'ocr' ? '사진·PDF 속 글자를 읽어 검색에 쓰고 본문에 넣을 수 있게 합니다' : '녹음을 글로 받아씁니다'}>
          {kind === 'ocr' ? <FileSearch size={13} /> : <Mic size={13} />} {label}
        </button>
      )}
      {open && (
        <div className="sn-ai-file-panel" role="region" aria-label={label}>
          <div className="flex items-center gap-2 text-[12px] font-semibold text-ink-3">
            <span className="flex-1">{label}</span>
            <button type="button" aria-label="닫기" onClick={() => setOpen(false)} className="rounded p-0.5 hover:bg-surface"><X size={13} /></button>
          </div>
          {busy && <div className="flex items-center gap-2 py-2 text-[13px] text-ink-2"><Loader2 size={14} className="animate-spin" /> {kind === 'ocr' ? '글자를 읽는 중…' : '받아쓰는 중… (긴 녹음은 몇 분 걸립니다)'}</div>}
          {error && <div className="py-1 text-[13px] text-danger" role="alert">{error}</div>}
          {!busy && known && (
            text ? (
              <>
                <div className="max-h-[200px] overflow-y-auto whitespace-pre-wrap py-1 text-[13px] leading-5 text-ink">{text}</div>
                <div className="mt-1 flex gap-1.5">
                  <button type="button" onClick={insert} className="sn-ai-file-btn"><Plus size={13} /> 본문에 넣기</button>
                  {kind === 'audio' && enabled && (
                    <button type="button" onClick={() => void meeting()} disabled={summing} className="sn-ai-file-btn" title="받아쓴 글을 요약·결정한 것·할 일로 정리해 아래에 넣습니다">
                      {summing ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} 회의 요약
                    </button>
                  )}
                  <button type="button" onClick={() => void navigator.clipboard?.writeText(text).catch(() => {})} className="sn-ai-file-btn"><Copy size={13} /> 복사</button>
                </div>
                {kind === 'ocr' && <p className="mt-1 text-[11px] text-ink-3">이 글자로도 노트를 검색할 수 있습니다.</p>}
              </>
            ) : (
              <div className="py-1 text-[13px] text-ink-2">{kind === 'ocr' ? '글자를 찾지 못했습니다.' : '들리는 말이 없습니다.'}</div>
            )
          )}
        </div>
      )}
    </div>
  );
}
