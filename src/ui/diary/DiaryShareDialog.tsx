/**
 * 일기 공유·내보내기: 기간을 고르고(일기마다 빼기 가능) → 링크로 공유(비밀번호·위치 숨기기·기한) / Word / PDF.
 * 만든 링크 목록도 여기서 복사하고 끈다.
 */
import { useEffect, useMemo, useState } from 'react';
import { Copy, FileDown, Link2, Loader2, Printer, Trash2, X } from 'lucide-react';
import { dayKey, formatDiaryDate, type DiaryNote } from '../../core/diary';
import { diaryLinkApi, getSession, shareOrigin, type DiaryLinkInfo } from '../../db/server';
import { useDialogs } from '../dialogs';
import { entryTitle, exportDiaryDocx, printDiary, rangeLabel } from './exportDiary';

export const diaryLinkUrl = (token: string) => `${shareOrigin()}/?diary=${encodeURIComponent(token)}`;
const MAX_LINK = 1000; // 링크 하나에 담는 일기 수 (서버 diarylinks.MAX_ENTRIES)
/** 다음 날 0시. 24시간을 더하면 서머타임이 바뀌는 날(여행지 시간대)에 한 시간이 빠지거나 겹친다 */
const nextDay = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d + 1).getTime(); };
const fromDay = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };

export function DiaryShareDialog({ all, initial, syncNow, onClose }: { all: DiaryNote[]; initial: DiaryNote[]; syncNow?: () => Promise<unknown>; onClose(): void }) {
  const { toast, confirm } = useDialogs();
  const sorted = useMemo(() => [...all].sort((a, b) => a.diary.occurredAt - b.diary.occurredAt), [all]);
  const init = initial.length ? [...initial].sort((a, b) => a.diary.occurredAt - b.diary.occurredAt) : sorted;
  const [from, setFrom] = useState(init.length ? dayKey(init[0].diary.occurredAt) : dayKey(Date.now()));
  const [to, setTo] = useState(init.length ? dayKey(init[init.length - 1].diary.occurredAt) : dayKey(Date.now()));
  const [off, setOff] = useState<Set<string>>(() => new Set(initial.length && initial.length < all.length ? all.filter((n) => !initial.includes(n)).map((n) => n.guid) : []));
  const inRange = useMemo(() => {
    const a = fromDay(from);
    const b = nextDay(to);
    return sorted.filter((n) => n.diary.occurredAt >= a && n.diary.occurredAt < b);
  }, [sorted, from, to]);
  const picked = inRange.filter((n) => !off.has(n.guid));
  const [title, setTitle] = useState('');
  const shownTitle = title.trim() || rangeLabel(picked) || '일기';
  const [password, setPassword] = useState('');
  const [hideLoc, setHideLoc] = useState(false);
  const [expires, setExpires] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [made, setMade] = useState<string | null>(null);
  const [links, setLinks] = useState<DiaryLinkInfo[] | null>(null);
  const online = !!getSession();
  const loadLinks = () => { if (online) diaryLinkApi.list().then(setLinks, () => setLinks([])); };
  useEffect(loadLinks, [online]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (what: string, fn: () => Promise<void>) => {
    if (!picked.length) return toast('고른 일기가 없습니다.');
    setBusy(what);
    try { await fn(); } catch (e) { toast(String((e as Error)?.message ?? e)); } finally { setBusy(null); }
  };
  const copy = (token: string) => navigator.clipboard?.writeText(diaryLinkUrl(token)).then(() => toast('링크를 복사했습니다'), () => toast(diaryLinkUrl(token)));

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/20 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div role="dialog" aria-label="일기 공유·내보내기" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && onClose()}
        className="flex max-h-[calc(100dvh-32px)] w-[560px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-line bg-app shadow-modal">
        <div className="flex items-center gap-3 px-6 pb-3 pt-5">
          <h2 className="flex-1 text-[19px] font-semibold text-ink">일기 공유·내보내기</h2>
          <button onClick={onClose} aria-label="닫기" className="rounded-full p-1 text-ink-2 hover:bg-surface"><X size={18} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-5">
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
            <span>기간</span>
            <input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} aria-label="시작 날짜" className="h-8 rounded-lg border border-line bg-transparent px-2 text-ink" />
            <span>~</span>
            <input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} aria-label="끝 날짜" className="h-8 rounded-lg border border-line bg-transparent px-2 text-ink" />
            <span className="ml-auto text-ink-3">{picked.length}/{inRange.length}개 고름</span>
          </div>
          <ul className="mt-2 max-h-48 overflow-y-auto rounded-lg border border-line" aria-label="고른 일기">
            {!inRange.length && <li className="px-3 py-3 text-[13px] text-ink-3">이 기간에 일기가 없습니다.</li>}
            {inRange.map((n) => (
              <li key={n.guid}>
                <label className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-[13px] hover:bg-surface">
                  <input type="checkbox" checked={!off.has(n.guid)} onChange={(e) => setOff((s) => { const x = new Set(s); if (e.target.checked) x.delete(n.guid); else x.add(n.guid); return x; })} />
                  <span className="w-[92px] shrink-0 text-ink-3">{formatDiaryDate(n.diary.occurredAt, false).replace(/^\d+년 /, '')}</span>
                  <span className="min-w-0 truncate text-ink">{entryTitle(n)}</span>
                </label>
              </li>
            ))}
          </ul>
          <label className="mt-3 block text-[12.5px] text-ink-2">제목
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={rangeLabel(picked) || '일기'} maxLength={120} className="mt-1 h-9 w-full rounded-lg border border-line bg-transparent px-3 text-[14px] text-ink outline-none focus:border-accent" />
          </label>

          <section className="mt-5">
            <h3 className="text-[14px] font-semibold text-ink">내보내기</h3>
            <div className="mt-2 flex flex-wrap gap-2">
              <button onClick={() => void run('docx', () => exportDiaryDocx(shownTitle, picked, setBusy))} disabled={!!busy} className="flex h-9 items-center gap-1.5 rounded-full border border-line px-4 text-[13px] font-medium text-ink hover:bg-surface">
                {busy && busy !== 'pdf' && busy !== 'link' ? <Loader2 size={15} className="animate-spin" /> : <FileDown size={15} />} Word (.docx)
              </button>
              <button onClick={() => void run('pdf', () => printDiary(shownTitle, picked))} disabled={!!busy} className="flex h-9 items-center gap-1.5 rounded-full border border-line px-4 text-[13px] font-medium text-ink hover:bg-surface">
                {busy === 'pdf' ? <Loader2 size={15} className="animate-spin" /> : <Printer size={15} />} 인쇄 · PDF로 저장
              </button>
            </div>
            {busy && busy !== 'pdf' && busy !== 'link' && busy !== 'docx' && <p className="mt-1 text-[12px] text-ink-3">{busy}</p>}
          </section>

          <section className="mt-5">
            <h3 className="text-[14px] font-semibold text-ink">링크로 공유</h3>
            {!online ? (
              <p className="mt-1 text-[13px] text-ink-2">로그인해서 서버에 연결되어 있어야 링크를 만들 수 있습니다.</p>
            ) : (
              <>
                <p className="mt-1 text-[12.5px] leading-5 text-ink-2">받은 사람은 로그인 없이 고른 일기만 읽을 수 있습니다. 나중에 일기를 고치면 링크에도 보이고, 휴지통에 넣으면 빠집니다.</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="비밀번호 (선택)" aria-label="링크 비밀번호" autoComplete="new-password" maxLength={200}
                    className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-transparent px-3 text-[13.5px] text-ink outline-none focus:border-accent" />
                  <select value={expires ?? ''} onChange={(e) => setExpires(e.target.value ? Number(e.target.value) : null)} aria-label="링크 기한" className="h-9 rounded-lg border border-line bg-transparent px-2 text-[13px] text-ink">
                    <option value="">기한 없음</option><option value="7">7일</option><option value="30">30일</option><option value="365">1년</option>
                  </select>
                </div>
                <label className="mt-2 flex items-center gap-2 text-[13px] text-ink-2"><input type="checkbox" checked={hideLoc} onChange={(e) => setHideLoc(e.target.checked)} /> 지도 위치(좌표) 숨기기 — 장소 이름만 보임</label>
                <button disabled={!!busy} onClick={() => void run('link', async () => {
                  if (picked.length > MAX_LINK) throw new Error(`링크 하나에 일기 ${MAX_LINK.toLocaleString('ko-KR')}개까지 담을 수 있습니다. 기간을 나눠 주세요.`);
                  await syncNow?.(); // 방금 쓴 일기도 서버에 있어야 링크에 담긴다
                  const r = await diaryLinkApi.create({ title: shownTitle, guids: picked.map((n) => n.guid), password: password || undefined, hideLocation: hideLoc, expiresDays: expires });
                  setMade(r.token);
                  await navigator.clipboard?.writeText(diaryLinkUrl(r.token)).catch(() => undefined);
                  toast(`일기 ${r.count}개 링크를 만들고 복사했습니다`);
                  setPassword('');
                  loadLinks();
                })} className="mt-3 flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-[13px] font-medium text-on-primary">
                  {busy === 'link' ? <Loader2 size={15} className="animate-spin" /> : <Link2 size={15} />} 링크 만들기
                </button>
                {made && (
                  <div className="mt-2 flex items-center gap-2">
                    <input readOnly value={diaryLinkUrl(made)} aria-label="만든 링크" onFocus={(e) => e.target.select()} className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-panel px-3 text-[12px] text-ink-2 outline-none" />
                    <button onClick={() => copy(made)} className="flex h-9 items-center gap-1 rounded-lg border border-line px-3 text-[12.5px] text-ink hover:bg-surface"><Copy size={14} /> 복사</button>
                  </div>
                )}
                {!!links?.length && (
                  <div className="mt-4">
                    <h4 className="text-[12.5px] font-semibold text-ink-2">만든 링크</h4>
                    <ul className="mt-1">
                      {links.map((l) => {
                        const expired = !!l.expires && l.expires < Date.now();
                        return (
                          <li key={l.token} className="flex items-center gap-2 py-1 text-[13px]">
                            <span className="min-w-0 flex-1 truncate text-ink">{l.title} <span className="text-ink-3">· {l.count}개{l.password ? ' · 🔒' : ''}{l.hideLocation ? ' · 위치 숨김' : ''}{l.expires ? (expired ? ' · 기한 지남' : ` · ${new Date(l.expires).toLocaleDateString('ko-KR')}까지`) : ''}</span></span>
                            <button onClick={() => copy(l.token)} aria-label={`${l.title} 링크 복사`} title="복사" className="rounded-md p-1.5 text-ink-2 hover:bg-surface hover:text-ink"><Copy size={14} /></button>
                            <button aria-label={`${l.title} 링크 끄기`} title="링크 끄기" className="rounded-md p-1.5 text-ink-2 hover:bg-surface hover:text-danger" onClick={async () => {
                              if (!(await confirm({ title: '링크 끄기', body: `'${l.title}' 링크로는 더 이상 열 수 없게 됩니다.`, confirmText: '끄기', danger: true }))) return;
                              await diaryLinkApi.remove(l.token).catch((e) => toast(String(e?.message ?? e)));
                              loadLinks();
                            }}><Trash2 size={14} /></button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
