/**
 * 노트북 화면 · 태그 화면 (Evernote 사이드바의 'Notebooks' · 'Tags' 페이지).
 * 노트북은 표(이름 · 노트 수 · 수정한 날짜 · 공유), 태그는 표 또는 가나다 묶음 보기에 색·하위 태그·노트 수.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { Fragment, useMemo, useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, Hash, Layers, Plus, Search, Star, Users } from 'lucide-react';
import { db } from '../db/db';
import { repo } from '../db/repo';
import type { Notebook, Tag } from '../core/types';
import { Menu } from './Menu';
import { useDialogs, useSafe } from './dialogs';
import { TagColorPicker, tagIconStyle } from './tagStyle';
import { relTime, type View } from './view';

export interface NotebookShareHook { isShared(guid: string): boolean; open(nb: Notebook): void }

type NbSort = 'name' | 'updated' | 'count';

const th = 'px-3 py-2 text-left text-[12px] font-semibold text-ink-2';
const td = 'px-3 py-2 text-[13px]';

function PaneHeader({ icon, title, count, q, setQ, placeholder, onAdd, addLabel, children }: { icon: React.ReactNode; title: string; count: number; q: string; setQ(v: string): void; placeholder: string; onAdd(): void; addLabel: string; children?: React.ReactNode }) {
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line px-6 py-4">
      <h1 className="flex items-center gap-2 text-[22px] font-semibold text-ink">{icon} {title}</h1>
      <span className="text-[13px] text-ink-3">{count}개</span>
      <div className="flex-1" />
      {children}
      <label className="flex h-9 w-[240px] items-center gap-2 rounded-full bg-surface px-3 text-ink-2">
        <Search size={15} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3" />
      </label>
      <button onClick={onAdd} className="flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-[13px] font-semibold text-on-primary"><Plus size={15} strokeWidth={2.5} /> {addLabel}</button>
    </header>
  );
}

export function NotebooksPane({ setView, notebookShare }: { setView(v: View): void; notebookShare?: NotebookShareHook }) {
  const data = useLiveQuery(async () => ({ notebooks: await db.notebooks.toArray(), notes: await db.notes.filter((n) => n.active).toArray(), shortcuts: await repo.getShortcuts() }), []);
  const { prompt, confirm, toast } = useDialogs();
  const safe = useSafe();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<NbSort>('name');
  const [closed, setClosed] = useState<Set<string>>(new Set());

  const stats = useMemo(() => {
    const m = new Map<string, { count: number; updated: number }>();
    for (const n of data?.notes ?? []) {
      const s = m.get(n.notebookGuid) ?? { count: 0, updated: 0 };
      s.count++;
      s.updated = Math.max(s.updated, n.updated);
      m.set(n.notebookGuid, s);
    }
    return m;
  }, [data]);
  const stat = (nb: Notebook) => stats.get(nb.guid) ?? { count: 0, updated: nb.updated };
  const cmp = (a: Notebook, b: Notebook) =>
    sort === 'updated' ? stat(b).updated - stat(a).updated : sort === 'count' ? stat(b).count - stat(a).count : a.name.localeCompare(b.name, 'ko');

  const s = q.trim().toLowerCase();
  const shown = (data?.notebooks ?? []).filter((n) => !s || n.name.toLowerCase().includes(s) || (n.stack ?? '').toLowerCase().includes(s));
  const stacks = [...new Set(shown.map((n) => n.stack).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, 'ko'));
  const loose = shown.filter((n) => !n.stack).sort(cmp);
  const isShortcut = (kind: 'notebook' | 'stack', id: string) => !!data?.shortcuts.some((x) => x.kind === kind && x.id === id);

  const menu = (nb: Notebook) => [
    { label: '노트 보기', onSelect: () => setView({ type: 'notebook', guid: nb.guid }) },
    { label: '이름 바꾸기', separatorBefore: true, onSelect: async () => { const n = await prompt({ title: '노트북 이름 바꾸기', initial: nb.name }); if (n != null) safe(() => repo.renameNotebook(nb.guid, n)); } },
    { label: nb.stack ? '스택 바꾸기·빼기' : '스택에 넣기', onSelect: async () => { const v = await prompt({ title: '스택', label: '스택 이름 (비우면 스택에서 뺌)', initial: nb.stack ?? '' }); if (v != null) safe(() => repo.setNotebookStack(nb.guid, v)); } },
    { label: '기본 노트북으로 지정', disabled: nb.isDefault, onSelect: () => safe(() => repo.setDefaultNotebook(nb.guid)) },
    { label: isShortcut('notebook', nb.guid) ? '바로가기에서 빼기' : '바로가기에 추가', onSelect: () => safe(() => repo.toggleShortcut({ kind: 'notebook', id: nb.guid })) },
    ...(notebookShare ? [{ label: notebookShare.isShared(nb.guid) ? '노트북 공유 설정' : '노트북 공유', onSelect: () => notebookShare.open(nb) }] : []),
    { label: '노트북 삭제', danger: true, separatorBefore: true, onSelect: async () => {
      if (await confirm({ title: `'${nb.name}' 삭제`, body: '노트북 안의 노트는 휴지통으로 이동합니다.', confirmText: '삭제', danger: true })) safe(() => repo.deleteNotebook(nb.guid));
    } },
  ];

  const row = (nb: Notebook, depth: number) => (
    <tr key={nb.guid} className="group border-b border-line/60 hover:bg-surface/60">
      <td className={td} style={{ paddingLeft: 12 + depth * 22 }}>
        <button onClick={() => setView({ type: 'notebook', guid: nb.guid })} className="flex min-w-0 items-center gap-2 text-left font-medium text-ink hover:underline">
          <BookOpen size={15} className="shrink-0 text-ink-2" />
          <span className="truncate">{nb.name}</span>
          {nb.isDefault && <span className="shrink-0 rounded bg-surface px-1.5 text-[11px] font-normal text-ink-2">기본</span>}
          {isShortcut('notebook', nb.guid) && <Star size={12} className="shrink-0 fill-current text-primary" aria-label="바로가기" />}
        </button>
      </td>
      <td className={`${td} text-ink-2`}>{stat(nb).count.toLocaleString('ko-KR')}</td>
      <td className={`${td} text-ink-2`}>{relTime(stat(nb).updated)}</td>
      <td className={`${td} text-ink-2`}>{notebookShare?.isShared(nb.guid) ? <span className="flex items-center gap-1"><Users size={13} /> 공유 중</span> : '나만'}</td>
      <td className="w-10 pr-2 text-right"><div className="opacity-60 group-hover:opacity-100 focus-within:opacity-100"><Menu items={menu(nb)} label={`'${nb.name}' 작업`} /></div></td>
    </tr>
  );

  const add = async () => {
    const n = await prompt({ title: '새 노트북', label: '이름' });
    if (!n) return;
    const nb = await safe(() => repo.createNotebook(n));
    if (nb) toast(`'${nb.name}' 노트북을 만들었습니다.`);
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-editor">
      <PaneHeader icon={<BookOpen size={20} />} title="노트북" count={data?.notebooks.length ?? 0} q={q} setQ={setQ} placeholder="노트북 찾기" onAdd={add} addLabel="새 노트북">
        <Menu label="노트북 정렬" trigger={<span className="flex items-center gap-1 px-2 text-[12px]">정렬 · {{ name: '이름', updated: '수정한 날짜', count: '노트 수' }[sort]} <ChevronDown size={12} /></span>}
          items={(['name', 'updated', 'count'] as NbSort[]).map((k) => ({ label: (k === sort ? '✓ ' : '   ') + { name: '이름', updated: '수정한 날짜', count: '노트 수' }[k], onSelect: () => setSort(k) }))} />
      </PaneHeader>
      <div className="flex-1 overflow-y-auto px-4 pb-10">
        <table className="w-full table-fixed">
          <colgroup><col /><col className="w-[90px]" /><col className="w-[120px]" /><col className="w-[110px]" /><col className="w-10" /></colgroup>
          <thead className="sticky top-0 bg-editor"><tr className="border-b border-line"><th className={th}>이름</th><th className={th}>노트</th><th className={th}>수정</th><th className={th}>공유</th><th /></tr></thead>
          <tbody>
            {stacks.map((st) => {
              const nbs = shown.filter((n) => n.stack === st).sort(cmp);
              const open = !closed.has(st);
              return (
                <Fragment key={`s:${st}`}>
                  <tr className="group border-b border-line/60 hover:bg-surface/60">
                    <td className={td}>
                      <div className="flex items-center gap-1.5">
                        <button onClick={() => setClosed((c) => { const n = new Set(c); if (n.has(st)) n.delete(st); else n.add(st); return n; })} aria-label={open ? '접기' : '펼치기'} className="rounded p-0.5 text-ink-2 hover:bg-surface">{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>
                        <button onClick={() => setView({ type: 'stack', name: st })} className="flex min-w-0 items-center gap-2 font-semibold text-ink hover:underline"><Layers size={15} className="shrink-0 text-ink-2" /><span className="truncate">{st}</span></button>
                        <span className="text-[12px] text-ink-3">노트북 {nbs.length}</span>
                      </div>
                    </td>
                    <td className={`${td} text-ink-2`}>{nbs.reduce((a, n) => a + stat(n).count, 0).toLocaleString('ko-KR')}</td>
                    <td className={`${td} text-ink-2`}>{relTime(Math.max(0, ...nbs.map((n) => stat(n).updated)))}</td>
                    <td />
                    <td className="w-10 pr-2 text-right"><div className="opacity-60 group-hover:opacity-100 focus-within:opacity-100">
                      <Menu label={`'${st}' 스택 작업`} items={[
                        { label: isShortcut('stack', st) ? '바로가기에서 빼기' : '바로가기에 추가', onSelect: () => safe(() => repo.toggleShortcut({ kind: 'stack', id: st })) },
                        { label: '스택 이름 바꾸기', onSelect: async () => { const v = await prompt({ title: '스택 이름 바꾸기', initial: st }); if (v != null) for (const n of nbs) await safe(() => repo.setNotebookStack(n.guid, v)); } },
                        { label: '스택 풀기 (노트북은 남김)', onSelect: async () => { for (const n of nbs) await safe(() => repo.setNotebookStack(n.guid, '')); } },
                      ]} />
                    </div></td>
                  </tr>
                  {open && nbs.map((nb) => row(nb, 1))}
                </Fragment>
              );
            })}
            {loose.map((nb) => row(nb, 0))}
          </tbody>
        </table>
        {!shown.length && <div className="py-16 text-center text-[14px] text-ink-3">{data?.notebooks.length ? '맞는 노트북이 없습니다' : '노트북이 없습니다'}</div>}
      </div>
    </div>
  );
}

type TagSort = 'name' | 'count';

export function TagsPane({ setView }: { setView(v: View): void }) {
  const data = useLiveQuery(async () => ({ tags: await db.tags.toArray(), notes: await db.notes.filter((n) => n.active && n.tagGuids.length > 0).toArray(), shortcuts: await repo.getShortcuts() }), []);
  const { prompt, confirm } = useDialogs();
  const safe = useSafe();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<TagSort>('name');
  const [layout, setLayout] = useState<'groups' | 'table'>('groups');
  const [colorFor, setColorFor] = useState<Tag | null>(null);
  const tags = data?.tags ?? [];
  const count = useMemo(() => {
    const m = new Map<string, number>();
    for (const n of data?.notes ?? []) for (const g of n.tagGuids) m.set(g, (m.get(g) ?? 0) + 1);
    return m;
  }, [data]);
  const byGuid = new Map(tags.map((t) => [t.guid, t]));
  const path = (t: Tag) => {
    const out: string[] = [];
    let p = t.parentGuid ? byGuid.get(t.parentGuid) : undefined;
    while (p && out.length < 10) { out.unshift(p.name); p = p.parentGuid ? byGuid.get(p.parentGuid) : undefined; }
    return out.join(' › ');
  };
  const s = q.trim().toLowerCase();
  // 찾으면 맞은 태그의 상위 태그도 같이 보여 준다 (Evernote 태그 화면처럼)
  const match = new Set(tags.filter((t) => !s || t.name.toLowerCase().includes(s)).map((t) => t.guid));
  if (s) for (const g of [...match]) { let p = byGuid.get(g)?.parentGuid; while (p && !match.has(p)) { match.add(p); p = byGuid.get(p)?.parentGuid ?? null; } }
  const cmp = (a: Tag, b: Tag) => (sort === 'count' ? (count.get(b.guid) ?? 0) - (count.get(a.guid) ?? 0) : 0) || a.name.localeCompare(b.name, 'ko');
  const isShortcut = (id: string) => !!data?.shortcuts.some((x) => x.kind === 'tag' && x.id === id);

  const menu = (t: Tag) => [
    { label: '이름 바꾸기', onSelect: async () => { const n = await prompt({ title: '태그 이름 바꾸기', initial: t.name }); if (n != null) safe(() => repo.renameTag(t.guid, n)); } },
    { label: '색 바꾸기', onSelect: () => setColorFor(t) },
    { label: '하위 태그 만들기', onSelect: async () => { const n = await prompt({ title: `'${t.name}' 아래 새 태그` }); if (n) safe(() => repo.createTag(n, t.guid)); } },
    { label: '상위 태그 바꾸기', onSelect: async () => {
      const n = await prompt({ title: '상위 태그', label: '상위 태그 이름 (비우면 맨 위로)', initial: t.parentGuid ? byGuid.get(t.parentGuid)?.name ?? '' : '' });
      if (n == null) return;
      const parent = n.trim() ? tags.find((x) => x.name.toLowerCase() === n.trim().toLowerCase()) : null;
      if (n.trim() && !parent) return safe(async () => { throw new Error(`'${n}' 태그가 없습니다.`); });
      safe(() => repo.setTagParent(t.guid, parent?.guid ?? null));
    } },
    { label: isShortcut(t.guid) ? '바로가기에서 빼기' : '바로가기에 추가', onSelect: () => safe(() => repo.toggleShortcut({ kind: 'tag', id: t.guid })) },
    { label: '태그 삭제', danger: true, separatorBefore: true, onSelect: async () => {
      if (await confirm({ title: `'${t.name}' 태그 삭제`, body: '노트에서 이 태그가 떨어집니다. 노트는 지워지지 않습니다.', confirmText: '삭제', danger: true })) safe(() => repo.deleteTag(t.guid));
    } },
  ];

  const tagButton = (t: Tag) => (
    <button onClick={() => setView({ type: 'tag', guid: t.guid })} className="flex min-w-0 items-center gap-1.5 text-left text-ink hover:underline">
      <Hash size={14} className="shrink-0" style={tagIconStyle(t) ?? { color: 'var(--color-ink-2)' }} />
      <span className="truncate">{t.name}</span>
      {isShortcut(t.guid) && <Star size={11} className="shrink-0 fill-current text-primary" aria-label="바로가기" />}
    </button>
  );

  // 표 보기: 트리 순서 (상위 → 하위)
  const tree: { t: Tag; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const t of tags.filter((x) => (x.parentGuid ?? null) === parent && match.has(x.guid)).sort(cmp)) { tree.push({ t, depth }); if (depth < 10) walk(t.guid, depth + 1); }
  };
  walk(null, 0);
  // 고아(상위가 지워진) 태그
  for (const t of tags) if (match.has(t.guid) && t.parentGuid && !byGuid.has(t.parentGuid) && !tree.some((x) => x.t.guid === t.guid)) tree.push({ t, depth: 0 });

  // 묶음 보기: 첫 글자로
  const groups = new Map<string, Tag[]>();
  for (const t of tags.filter((x) => match.has(x.guid)).sort(cmp)) {
    const k = firstLetter(t.name);
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  const groupKeys = [...groups.keys()].sort((a, b) => a.localeCompare(b, 'ko'));

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-editor">
      <PaneHeader icon={<Hash size={20} />} title="태그" count={tags.length} q={q} setQ={setQ} placeholder="태그 찾기" addLabel="새 태그"
        onAdd={async () => { const n = await prompt({ title: '새 태그', label: '이름 (쉼표 불가)' }); if (n) safe(() => repo.createTag(n)); }}>
        <div className="flex rounded-full bg-surface p-0.5 text-[12px]" role="tablist" aria-label="보기">
          {(['groups', 'table'] as const).map((l) => <button key={l} role="tab" aria-selected={layout === l} onClick={() => setLayout(l)} className={`h-7 rounded-full px-3 ${layout === l ? 'bg-editor font-semibold text-ink shadow-sm' : 'text-ink-2'}`}>{l === 'groups' ? '묶음' : '표'}</button>)}
        </div>
        <Menu label="태그 정렬" trigger={<span className="flex items-center gap-1 px-2 text-[12px]">정렬 · {sort === 'name' ? '이름' : '노트 수'} <ChevronDown size={12} /></span>}
          items={(['name', 'count'] as TagSort[]).map((k) => ({ label: (k === sort ? '✓ ' : '   ') + (k === 'name' ? '이름' : '노트 수'), onSelect: () => setSort(k) }))} />
      </PaneHeader>
      <div className="flex-1 overflow-y-auto px-6 pb-10">
        {!match.size && <div className="py-16 text-center text-[14px] text-ink-3">{tags.length ? '맞는 태그가 없습니다' : '태그가 없습니다. 노트 아래쪽이나 본문의 #태그로 붙일 수 있습니다.'}</div>}
        {layout === 'groups' ? (
          <div className="columns-1 gap-8 pt-4 sm:columns-2 xl:columns-3">
            {groupKeys.map((k) => (
              <section key={k} className="mb-5 break-inside-avoid">
                <h2 className="mb-1.5 border-b border-line pb-1 text-[13px] font-semibold text-ink-2">{k}</h2>
                {groups.get(k)!.map((t) => (
                  <div key={t.guid} className="group flex h-8 items-center gap-2 rounded-md px-1 text-[13px] hover:bg-surface/60">
                    <div className="min-w-0 flex-1">{tagButton(t)}{t.parentGuid && <span className="sr-only"> ({path(t)} 아래)</span>}</div>
                    {t.parentGuid && <span className="max-w-[40%] truncate text-[11px] text-ink-3" title={path(t)}>{path(t)}</span>}
                    <span className="text-[12px] tabular-nums text-ink-3">{count.get(t.guid) ?? 0}</span>
                    <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100"><Menu items={menu(t)} label={`'${t.name}' 작업`} /></div>
                  </div>
                ))}
              </section>
            ))}
          </div>
        ) : (
          <table className="w-full table-fixed">
            <colgroup><col /><col className="w-[90px]" /><col className="w-10" /></colgroup>
            <thead className="sticky top-0 bg-editor"><tr className="border-b border-line"><th className={th}>이름</th><th className={th}>노트</th><th /></tr></thead>
            <tbody>
              {tree.map(({ t, depth }) => (
                <tr key={t.guid} className="group border-b border-line/60 hover:bg-surface/60">
                  <td className={td} style={{ paddingLeft: 12 + depth * 22 }}>{tagButton(t)}</td>
                  <td className={`${td} tabular-nums text-ink-2`}>{count.get(t.guid) ?? 0}</td>
                  <td className="w-10 pr-2 text-right"><div className="opacity-60 group-hover:opacity-100 focus-within:opacity-100"><Menu items={menu(t)} label={`'${t.name}' 작업`} /></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {colorFor && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" role="dialog" aria-label={`'${colorFor.name}' 태그 색`} onMouseDown={(e) => e.target === e.currentTarget && setColorFor(null)} onKeyDown={(e) => e.key === 'Escape' && setColorFor(null)}>
          <div className="rounded-2xl bg-app p-5 shadow-pop">
            <h2 className="mb-3 text-[15px] font-semibold text-ink">'{colorFor.name}' 태그 색</h2>
            <TagColorPicker value={colorFor.color ?? null} onPick={(c) => { const g = colorFor.guid; setColorFor(null); safe(() => repo.setTagColor(g, c)); }} />
          </div>
        </div>
      )}
    </div>
  );
}

/** 묶음 제목: 한글은 초성(ㄱ~ㅎ), 영문은 대문자, 나머지는 '#' */
export function firstLetter(name: string): string {
  const c = name.trim().charAt(0);
  if (!c) return '#';
  const code = c.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'[Math.floor((code - 0xac00) / 588)];
  if (/[a-z]/i.test(c)) return c.toUpperCase();
  if (/[ㄱ-ㅎ]/.test(c)) return c;
  return '#';
}
