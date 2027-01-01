/**
 * 다른 캘린더와 연결 (캘린더 화면 위 '다른 캘린더' 단추).
 * - 같이 쓰기(로그인 때): 구글·아웃룩 계정을 연결해 일정을 양방향으로 맞춘다 (CalendarSync).
 * - 내 캘린더 보내기: 서버의 구독 주소(.ics)를 켜고 복사하거나 구글 캘린더에 바로 추가. 일정·작업 마감·노트 리마인더가 보인다(읽기 전용).
 * - 가져오기: 다른 캘린더에서 내려받은 .ics 파일의 일정을 넣는다. 같은 일정(UID)은 다시 가져오면 덮어쓴다.
 */
import { focusDialog } from '../focusDialog';
import { useEffect, useRef, useState } from 'react';
import { CalendarPlus, Copy, ExternalLink, Loader2, RefreshCw, Upload, X } from 'lucide-react';
import { eventInit, feedUrls, guidForUid, localTimeZone, parseIcs, type CalFeed } from '../../core/ical';
import { calFeedApi, getSession, shareOrigin } from '../../db/server';
import { db } from '../../db/db';
import { repo } from '../../db/repo';
import { useDialogs } from '../dialogs';
import { CalendarSync } from './CalendarSync';

export function CalendarConnect({ onClose }: { onClose(): void }) {
  const { confirm, toast } = useDialogs();
  const loggedIn = !!getSession();
  const [feed, setFeed] = useState<CalFeed | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imported, setImported] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!loggedIn) return;
    calFeedApi.get().then(setFeed, (e) => setError(e instanceof Error ? e.message : String(e)));
  }, [loggedIn]);

  const run = async (f: () => Promise<CalFeed>) => {
    setBusy(true);
    try {
      setFeed(await f());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const set = (patch: Partial<Pick<CalFeed, 'tasks' | 'reminders'>> & { reset?: boolean }) =>
    run(() => calFeedApi.set({ tz: localTimeZone(), tasks: patch.tasks ?? feed?.tasks ?? true, reminders: patch.reminders ?? feed?.reminders ?? true, reset: patch.reset }));

  const urls = feed?.enabled && feed.token ? feedUrls(shareOrigin(), feed.token, feed.url) : null;
  const local = urls && /^(https?:\/\/)?(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(urls.https);

  const importFile = async (f: File) => {
    const text = await f.text();
    const r = parseIcs(text);
    if (!r.events.length) { toast('이 파일에서 일정을 찾지 못했습니다. .ics 캘린더 파일인지 확인하세요.'); return; }
    let added = 0, updated = 0;
    for (const e of r.events) {
      const guid = await guidForUid(e.uid);
      if (await db.events.get(guid)) { await repo.updateEvent(guid, eventInit(e)); updated++; }
      else { await repo.createEvent({ ...eventInit(e), guid }); added++; }
    }
    const dropped = r.events.filter((e) => e.repeatDropped).length;
    const parts = [
      added ? `새 일정 ${added}개를 넣었습니다.` : '새 일정은 없습니다.',
      updated ? `이미 가져온 ${updated}개는 새 내용으로 바꿨습니다.` : '',
      dropped ? `복잡한 반복 규칙(끝나는 날·여러 요일 등)이 있는 ${dropped}개는 첫 회만 넣었습니다.` : '',
      r.skipped ? `시작 시각이 없거나 취소된 ${r.skipped}개는 건너뛰었습니다.` : '',
    ];
    setImported(`${r.name ? `'${r.name}': ` : ''}${parts.filter(Boolean).join(' ')}`);
  };

  const btn = 'flex h-8 items-center gap-1.5 rounded-full border border-line px-3 text-[13px] font-medium text-ink hover:bg-surface disabled:opacity-40';
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/20 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div
        role="dialog"
        ref={focusDialog}
        tabIndex={-1}
        aria-label="다른 캘린더와 연결"
        className="outline-none max-h-[calc(100vh-32px)] w-[520px] max-w-[calc(100vw-32px)] overflow-y-auto rounded-2xl border border-line bg-app p-6 shadow-modal"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <div className="mb-4 flex items-start gap-3">
          <h2 className="min-w-0 flex-1 text-[20px] font-semibold text-ink">다른 캘린더와 연결</h2>
          <button onClick={onClose} aria-label="닫기" className="rounded-full p-1 text-ink-2 hover:bg-surface"><X size={18} /></button>
        </div>

        {loggedIn && (
          <div className="mb-6 border-b border-line pb-5">
            <CalendarSync btn={btn} />
          </div>
        )}

        <section aria-label="내 캘린더 보내기">
          <h3 className="text-[15px] font-semibold text-ink">구글·애플·아웃룩 캘린더에서 보기</h3>
          <p className="mt-1 text-[13px] leading-5 text-ink-2">
            구독 주소를 켜고 다른 캘린더 앱에 '주소(URL)로 캘린더 추가'를 하면 이 앱의 일정이 그쪽에도 보입니다. 읽기 전용이고, 그쪽 앱이 몇 시간마다 새로 읽습니다.
          </p>
          {!loggedIn ? (
            <p className="mt-3 rounded-lg bg-surface px-3 py-2 text-[13px] text-ink-2">서버에 로그인하면 쓸 수 있습니다.</p>
          ) : !feed ? (
            <div className="mt-3 text-[13px] text-ink-3">{error ?? <Loader2 size={16} className="animate-spin" />}</div>
          ) : !feed.enabled ? (
            <button disabled={busy} onClick={() => void set({})} className="mt-3 h-9 rounded-full bg-primary px-4 text-[14px] font-semibold text-on-primary disabled:opacity-40">구독 주소 만들기</button>
          ) : (
            <div className="mt-3 space-y-3">
              <div className="flex items-center gap-2">
                <input readOnly value={urls!.https} aria-label="구독 주소" onFocus={(e) => e.target.select()} className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-editor px-3 text-[13px] text-ink outline-none" />
                <button
                  onClick={async () => { await navigator.clipboard?.writeText(urls!.https).catch(() => undefined); toast('구독 주소를 복사했습니다.'); }}
                  className={btn}
                ><Copy size={14} /> 복사</button>
              </div>
              <div className="flex flex-wrap gap-2">
                <a href={urls!.google} target="_blank" rel="noreferrer" className={btn}><ExternalLink size={14} /> 구글 캘린더에 추가</a>
                <a href={urls!.webcal} className={btn}><CalendarPlus size={14} /> 애플·아웃룩 캘린더에 추가</a>
              </div>
              {local && (
                <p className="rounded-lg bg-surface px-3 py-2 text-[12px] leading-5 text-ink-2">
                  지금 서버 주소가 집 안에서만 열리는 주소입니다. 구글 캘린더는 인터넷에서 열리는 주소(https)만 읽을 수 있으니, 서버를 밖에서 열 수 있게 한 뒤 그 주소로 추가하세요. 같은 와이파이의 휴대폰·컴퓨터 캘린더 앱은 이 주소로도 됩니다.
                </p>
              )}
              <div className="flex flex-col gap-1.5 text-[13px] text-ink">
                <label className="flex items-center gap-2"><input type="checkbox" checked={feed.tasks} disabled={busy} onChange={(e) => void set({ tasks: e.target.checked })} /> 마감일이 있는 작업도 보내기 (☐ 표시)</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={feed.reminders} disabled={busy} onChange={(e) => void set({ reminders: e.target.checked })} /> 노트 리마인더도 보내기 (🔔 표시)</label>
                <span className="text-[12px] text-ink-3">종일 일정 날짜는 이 기기 시간대({feed.tz})로 계산합니다.</span>
              </div>
              <div className="flex flex-wrap gap-2 border-t border-line pt-3">
                <button
                  disabled={busy}
                  onClick={async () => {
                    if (await confirm({ title: '새 구독 주소를 만들까요?', body: '지금 주소는 더 이상 열리지 않아서, 이미 추가한 캘린더 앱에는 새 주소로 다시 추가해야 합니다. 주소가 다른 사람에게 알려졌을 때 쓰세요.', confirmText: '새 주소 만들기' })) await set({ reset: true });
                  }}
                  className={btn}
                ><RefreshCw size={14} /> 새 주소 만들기</button>
                <button
                  disabled={busy}
                  onClick={async () => {
                    if (await confirm({ title: '구독 주소를 끌까요?', body: '추가해 둔 캘린더 앱에서 더 이상 일정이 새로 고쳐지지 않습니다.', confirmText: '끄기', danger: true })) await run(() => calFeedApi.off());
                  }}
                  className={`${btn} text-danger`}
                >끄기</button>
              </div>
            </div>
          )}
          {error && feed && <p className="mt-2 text-[13px] text-danger">{error}</p>}
        </section>

        <section aria-label="캘린더 파일 가져오기" className="mt-6 border-t border-line pt-5">
          <h3 className="text-[15px] font-semibold text-ink">다른 캘린더의 일정 가져오기</h3>
          <p className="mt-1 text-[13px] leading-5 text-ink-2">
            구글 캘린더(설정 → 가져오기 및 내보내기)나 다른 앱에서 내보낸 .ics 파일의 일정을 이 앱 일정으로 넣습니다. 같은 파일을 다시 가져오면 겹치지 않고 새 내용으로 바뀝니다.
          </p>
          <input
            ref={file}
            type="file"
            accept=".ics,text/calendar"
            hidden
            aria-label="캘린더 파일"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void importFile(f).catch((err) => toast(`가져오지 못했습니다: ${err instanceof Error ? err.message : String(err)}`));
            }}
          />
          <button onClick={() => file.current?.click()} className={`${btn} mt-3`}><Upload size={14} /> .ics 파일 고르기</button>
          {imported && <p role="status" className="mt-2 text-[13px] leading-5 text-ink">{imported}</p>}
        </section>
      </div>
    </div>
  );
}
