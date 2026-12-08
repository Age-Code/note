/**
 * 녹음 (명세 ② §9: 에디터 툴바에서 녹음 시작). 마이크로 녹음해 소리 첨부로 노트에 넣는다.
 * 서버에 받아쓰기가 설정돼 있으면 첨부 아래 '받아쓰기'로 글로 옮길 수 있다. 녹음 자체는 서버 없이도 된다.
 */
import { Circle, Loader2, Square, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

export const canRecord = () => typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

/** 최대 2시간 (명세: 전사 최대 2시간) */
const MAX_MS = 2 * 60 * 60 * 1000;

function pickMime(): string {
  for (const m of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']) {
    if (MediaRecorder.isTypeSupported?.(m)) return m;
  }
  return '';
}

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ''}${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
};

export function RecorderBar({ onDone, onCancel, onError }: { onDone(file: File): void; onCancel(): void; onError(message: string): void }) {
  const [state, setState] = useState<'starting' | 'recording' | 'saving'>('starting');
  const [elapsed, setElapsed] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const keep = useRef(true);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer = 0;
    const chunks: Blob[] = [];
    const started = Date.now();
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((s) => {
        stream = s;
        const mime = pickMime();
        const r = new MediaRecorder(s, mime ? { mimeType: mime } : undefined);
        rec.current = r;
        r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        r.onstop = () => {
          stream?.getTracks().forEach((t) => t.stop());
          if (!keep.current) return;
          const type = (r.mimeType || mime || 'audio/webm').split(';')[0];
          const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
          const d = new Date();
          const name = `녹음 ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(d.getMinutes())}.${ext}`;
          onDone(new File(chunks, name, { type }));
        };
        r.start(1000);
        setState('recording');
        timer = window.setInterval(() => {
          const ms = Date.now() - started;
          setElapsed(ms);
          if (ms >= MAX_MS && r.state === 'recording') r.stop();
        }, 500);
      })
      .catch(() => {
        onError('마이크를 쓸 수 없습니다. 브라우저·운영체제 설정에서 마이크 권한을 허용하세요.');
        onCancel();
      });
    return () => {
      window.clearInterval(timer);
      if (rec.current?.state === 'recording') {
        keep.current = false;
        rec.current.stop();
      }
      stream?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stop = () => {
    setState('saving');
    rec.current?.stop();
  };
  const cancel = () => {
    keep.current = false;
    rec.current?.stop();
    onCancel();
  };

  return (
    <div className="flex h-10 shrink-0 items-center gap-3 border-b border-line bg-surface px-4 text-[13px]" role="status" aria-label="녹음">
      {state === 'starting' ? <Loader2 size={14} className="animate-spin text-ink-2" /> : <Circle size={12} className="animate-pulse fill-danger text-danger" />}
      <span className="font-medium text-ink">{state === 'starting' ? '마이크 준비 중…' : state === 'saving' ? '녹음을 넣는 중…' : '녹음 중'}</span>
      <span className="tabular-nums text-ink-2">{clock(elapsed)}</span>
      <span className="flex-1" />
      <button onClick={stop} disabled={state !== 'recording'} className="flex h-7 items-center gap-1 rounded-full bg-primary px-3 font-semibold text-on-primary disabled:opacity-50"><Square size={12} /> 멈추고 넣기</button>
      <button onClick={cancel} aria-label="녹음 취소" title="녹음 취소" className="rounded-full p-1 text-ink-2 hover:bg-panel"><X size={15} /></button>
    </div>
  );
}
