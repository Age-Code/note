import { X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

/** Evernote 'Create new notebook' 같은 입력 창: 제목 · 설명 · 칸(placeholder) · (선택) 여러 줄 설명 칸 */
type PromptOpts = { title: string; label?: string; initial?: string; confirmText?: string; desc?: string; placeholder?: string; required?: boolean; extra?: { placeholder: string; initial?: string } };
type PromptReq = PromptOpts & { kind: 'prompt'; resolve: (v: { value: string; extra: string } | null) => void };
type ConfirmReq = { kind: 'confirm'; title: string; body?: string; confirmText?: string; danger?: boolean; resolve: (v: boolean) => void };
type Toast = { id: number; text: string; action?: { label: string; run: () => void } };

interface Ctx {
  prompt(o: PromptOpts): Promise<string | null>;
  /** 칸 두 개(이름 + 여러 줄 설명) */
  promptForm(o: PromptOpts): Promise<{ value: string; extra: string } | null>;
  confirm(o: Omit<ConfirmReq, 'kind' | 'resolve'>): Promise<boolean>;
  toast(text: string, action?: Toast['action']): void;
}
const DialogCtx = createContext<Ctx | null>(null);
export const useDialogs = () => useContext(DialogCtx)!;

export function DialogProvider({ children }: { children: ReactNode }) {
  const [req, setReq] = useState<PromptReq | ConfirmReq | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const promptForm = useCallback<Ctx['promptForm']>((o) => new Promise((resolve) => setReq({ kind: 'prompt', ...o, resolve })), []);
  const prompt = useCallback<Ctx['prompt']>((o) => promptForm(o).then((r) => (r ? r.value : null)), [promptForm]);
  const confirm = useCallback<Ctx['confirm']>((o) => new Promise((resolve) => setReq({ kind: 'confirm', ...o, resolve })), []);
  const toast = useCallback<Ctx['toast']>((text, action) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, action }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 6000);
  }, []);

  return (
    <DialogCtx.Provider value={{ prompt, promptForm, confirm, toast }}>
      {children}
      {req && <Modal req={req} close={() => setReq(null)} />}
      <div className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} className="flex items-center gap-4 rounded-lg bg-surface px-4 py-2.5 text-[13px] text-ink shadow-pop">
            <span>{t.text}</span>
            {t.action && (
              <button
                className="font-semibold text-accent"
                onClick={() => {
                  t.action!.run();
                  setToasts((x) => x.filter((y) => y.id !== t.id));
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </DialogCtx.Provider>
  );
}

function Modal({ req, close }: { req: PromptReq | ConfirmReq; close: () => void }) {
  const [value, setValue] = useState(req.kind === 'prompt' ? (req.initial ?? '') : '');
  const [extra, setExtra] = useState(req.kind === 'prompt' ? (req.extra?.initial ?? '') : '');
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);
  const cancel = () => {
    if (req.kind === 'prompt') req.resolve(null);
    else req.resolve(false);
    close();
  };
  const blocked = req.kind === 'prompt' && !!req.required && !value.trim();
  const ok = () => {
    if (blocked) return;
    if (req.kind === 'prompt') req.resolve({ value, extra });
    else req.resolve(true);
    close();
  };
  const desc = req.kind === 'prompt' ? req.desc : req.body;
  // Evernote 모달: 550폭 · 모서리 16 · 머리(제목 16/600 + ✕) · 설명 14 · 칸 40 · 아래 오른쪽 [취소(테두리)] [만들기]
  return (
    <div className="sn-backdrop fixed inset-0 z-[80] flex items-center justify-center p-4 backdrop-blur-[2px]" onMouseDown={cancel}>
      <form
        role="dialog"
        aria-label={req.title}
        className="w-[550px] max-w-full rounded-2xl border border-line bg-app px-6 pb-6 pt-4 shadow-modal"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          ok();
        }}
        onKeyDown={(e) => e.key === 'Escape' && cancel()}
      >
        <div className="mb-3 flex items-center gap-2">
          <h2 className="min-w-0 flex-1 truncate text-[16px] font-semibold text-ink">{req.title}</h2>
          <button type="button" aria-label="닫기" onClick={cancel} className="flex h-7 w-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface hover:text-ink"><X size={18} /></button>
        </div>
        {desc && <p className="mb-5 text-[14px] leading-5 text-ink-2">{desc}</p>}
        {req.kind === 'prompt' && (
          <label className="block">
            {req.label && <span className="mb-2 block text-[14px] font-semibold text-ink">{req.label}</span>}
            <input
              ref={inputRef}
              value={value}
              placeholder={req.placeholder}
              onChange={(e) => setValue(e.target.value)}
              className="h-10 w-full rounded-lg border border-line bg-transparent px-3 text-[14px] text-ink outline-none placeholder:text-ink-3 focus:border-accent"
            />
          </label>
        )}
        {req.kind === 'prompt' && req.extra && (
          <textarea value={extra} onChange={(e) => setExtra(e.target.value)} placeholder={req.extra.placeholder} aria-label={req.extra.placeholder} rows={2}
            className="mt-5 block w-full resize-none rounded-lg border border-line bg-transparent px-3 py-2 text-[14px] text-ink outline-none placeholder:text-ink-3 focus:border-accent" />
        )}
        <div className="mt-8 flex justify-end gap-3">
          <button type="button" onClick={cancel} className="h-10 min-w-24 rounded-lg border border-line px-4 text-[14px] font-semibold text-ink hover:bg-surface">
            취소
          </button>
          <button
            type="submit"
            disabled={blocked}
            autoFocus={req.kind === 'confirm'}
            className={`h-10 min-w-24 rounded-lg px-4 text-[14px] font-semibold disabled:bg-surface disabled:text-ink-3 ${req.kind === 'confirm' && req.danger ? 'bg-danger text-white' : 'bg-primary text-on-primary'}`}
          >
            {req.confirmText ?? '확인'}
          </button>
        </div>
      </form>
    </div>
  );
}

/** 저장소 오류(ValidationError 등)를 토스트로 */
export function useSafe() {
  const { toast } = useDialogs();
  return useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
      try {
        return await fn();
      } catch (e) {
        toast(e instanceof Error ? e.message : String(e));
        return undefined;
      }
    },
    [toast],
  );
}
