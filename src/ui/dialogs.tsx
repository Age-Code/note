import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

type PromptReq = { kind: 'prompt'; title: string; label?: string; initial?: string; confirmText?: string; resolve: (v: string | null) => void };
type ConfirmReq = { kind: 'confirm'; title: string; body?: string; confirmText?: string; danger?: boolean; resolve: (v: boolean) => void };
type Toast = { id: number; text: string; action?: { label: string; run: () => void } };

interface Ctx {
  prompt(o: Omit<PromptReq, 'kind' | 'resolve'>): Promise<string | null>;
  confirm(o: Omit<ConfirmReq, 'kind' | 'resolve'>): Promise<boolean>;
  toast(text: string, action?: Toast['action']): void;
}
const DialogCtx = createContext<Ctx | null>(null);
export const useDialogs = () => useContext(DialogCtx)!;

export function DialogProvider({ children }: { children: ReactNode }) {
  const [req, setReq] = useState<PromptReq | ConfirmReq | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const prompt = useCallback<Ctx['prompt']>((o) => new Promise((resolve) => setReq({ kind: 'prompt', ...o, resolve })), []);
  const confirm = useCallback<Ctx['confirm']>((o) => new Promise((resolve) => setReq({ kind: 'confirm', ...o, resolve })), []);
  const toast = useCallback<Ctx['toast']>((text, action) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, action }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 6000);
  }, []);

  return (
    <DialogCtx.Provider value={{ prompt, confirm, toast }}>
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
  const ok = () => {
    if (req.kind === 'prompt') req.resolve(value);
    else req.resolve(true);
    close();
  };
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/20 backdrop-blur-[2px]" onMouseDown={cancel}>
      <form
        className="w-[420px] rounded-2xl border border-line bg-app p-6 shadow-modal"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          ok();
        }}
        onKeyDown={(e) => e.key === 'Escape' && cancel()}
      >
        <h2 className="mb-3 text-[20px] font-semibold text-ink">{req.title}</h2>
        {req.kind === 'confirm' && req.body && <p className="mb-4 text-[14px] text-ink-2">{req.body}</p>}
        {req.kind === 'prompt' && (
          <label className="block">
            {req.label && <span className="mb-1.5 block text-[12px] font-medium text-ink-2">{req.label}</span>}
            <input
              ref={inputRef}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className="h-10 w-full rounded-lg border border-line bg-panel px-3 text-[14px] text-ink outline-none focus:border-accent"
            />
          </label>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={cancel} className="h-9 rounded-full px-4 text-[14px] text-ink-2 hover:bg-surface">
            취소
          </button>
          <button
            type="submit"
            autoFocus={req.kind === 'confirm'}
            className={`h-9 rounded-full px-4 text-[14px] font-semibold ${req.kind === 'confirm' && req.danger ? 'bg-danger text-white' : 'bg-primary text-on-primary'}`}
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
