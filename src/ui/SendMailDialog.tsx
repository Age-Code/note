/** 노트를 메일로 보내기 창 — 받는 사람(최대 5명)과 함께 보낼 말 */
import { useState } from 'react';
import { Loader2, Mail, X } from 'lucide-react';
import { isEmail, MAX_MAIL_TO, parseRecipients, type SendNoteApi } from '../core/sendNote';
import { useDialogs } from './dialogs';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function SendMailDialog({ api, owner, guid, title, onClose }: { api: SendNoteApi; owner: string; guid: string; title: string; onClose(): void }) {
  const { toast } = useDialogs();
  const [to, setTo] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const list = parseRecipients(to);
  const bad = list.find((t) => !isEmail(t));
  const problem = bad ? `메일 주소가 올바르지 않습니다: ${bad}` : list.length > MAX_MAIL_TO ? `한 번에 ${MAX_MAIL_TO}명까지 보낼 수 있습니다.` : null;

  const send = async () => {
    if (!list.length || problem || busy) return;
    setBusy(true);
    try {
      const r = await api.send(owner, guid, list, message);
      const extra = r.leftOut.length ? ` 크기 제한으로 뺀 첨부 ${r.leftOut.length}개가 있습니다.` : '';
      toast(`${r.sent}명에게 메일을 보냈습니다.${extra}`);
      onClose();
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/20 backdrop-blur-[2px]" onMouseDown={onClose}>
      <form
        role="dialog"
        aria-label="메일로 보내기"
        className="w-[460px] max-w-[calc(100vw-32px)] rounded-2xl border border-line bg-app p-6 shadow-modal"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
        onSubmit={(e) => { e.preventDefault(); void send(); }}
      >
        <div className="mb-4 flex items-start gap-3">
          <h2 className="min-w-0 flex-1 truncate text-[20px] font-semibold text-ink">'{title || '제목 없음'}' 메일로 보내기</h2>
          <button type="button" onClick={onClose} aria-label="닫기" className="rounded-full p-1 text-ink-2 hover:bg-surface"><X size={18} /></button>
        </div>
        <label className="mb-1 block text-[12px] font-semibold text-ink-2" htmlFor="sn-mail-to">받는 사람</label>
        <input
          id="sn-mail-to"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          placeholder="이메일 주소 (쉼표로 여러 명, 최대 5명)"
          autoFocus
          className="h-10 w-full rounded-lg border border-line bg-panel px-3 text-[14px] text-ink outline-none focus:border-accent"
        />
        {problem && <p className="mt-1 text-[12px] text-danger">{problem}</p>}
        <label className="mb-1 mt-4 block text-[12px] font-semibold text-ink-2" htmlFor="sn-mail-msg">함께 보낼 말 (선택)</label>
        <textarea
          id="sn-mail-msg"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          maxLength={2000}
          rows={3}
          className="w-full resize-none rounded-lg border border-line bg-panel px-3 py-2 text-[14px] text-ink outline-none focus:border-accent"
        />
        <p className="mt-2 text-[12px] leading-relaxed text-ink-3">
          노트 내용이 메일 본문으로 가고, 그림은 본문 안에, 다른 첨부는 메일 첨부로 붙습니다(모두 합쳐 10MB까지). 암호화한 글은 보내지 않습니다. 받는 사람이 답장하면 내 메일로 옵니다.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-9 rounded-full px-4 text-[14px] text-ink-2 hover:bg-surface">취소</button>
          <button disabled={busy || !list.length || !!problem} className="flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-[14px] font-semibold text-on-primary disabled:opacity-50">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Mail size={15} />} 보내기
          </button>
        </div>
      </form>
    </div>
  );
}
