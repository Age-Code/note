/**
 * 노트북 화면 · 태그 화면 (Evernote 사이드바의 'Notebooks' · 'Tags' 페이지).
 * 노트북은 표(이름 · 노트 수 · 수정한 날짜 · 공유), 태그는 표 또는 가나다 묶음 보기에 색·하위 태그·노트 수.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { Fragment, useMemo, useState } from 'react';
import { EmptyNotesArt } from './EmptyArt';
import { BookOpen, BookPlus, Tag as TagIcon, ChevronDown, ChevronRight, Eye, FileText, Filter, Hash, Layers, Search, Star, Users, X } from 'lucide-react';
import { TAG_COLORS, type TagColor } from '../core/tagColors';
import { db } from '../db/db';
import { repo } from '../db/repo';
import type { Notebook, Tag } from '../core/types';
import { Menu } from './Menu';
import { useDialogs, useSafe } from './dialogs';
import { TagColorPicker, tagIconStyle } from './tagStyle';
import { relTime, type View } from './view';

import type { NotebookShareHook } from './orgMenus';

type NbSort = 'name' | 'updated' | 'created' | 'count';
const NB_SORT_LABEL: Record<NbSort, string> = { name: '이름', updated: '수정한 날짜', created: '만든 날짜', count: '노트 수' };

const th = 'px-3 py-2.5 text-left text-[12px] font-semibold text-ink';
const td = 'px-3 py-2 text-[13px]';

function PaneHeader({ icon, title, count, q, setQ, placeholder, onAdd, addLabel, children }: { icon: React.ReactNode; title: string; count: number; q: string; setQ(v: string): void; placeholder: string; onAdd(): void; addLabel: string; children?: React.ReactNode }) {
  // Evernote 노트북·태그 화면: 위 줄 제목, 아래 줄 오른쪽에 '새 …'(테두리 알약) · 필터·정렬 · 찾기 칸
  return (
    <header className="shrink-0 px-5 pb-2 pt-[22px]">
      <div className="flex items-baseline gap-2">
        <h1 className="text-[20px] font-semibold leading-7 text-ink">{title}</h1>
        {count > 0 && <span className="text-[13px] text-ink-3">{count}</span>}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
        <button onClick={onAdd} className="flex h-8 items-center gap-1.5 rounded-full border border-line px-3 text-[13px] font-medium text-ink hover:bg-surface"><span className="text-accent">{icon}</span> {addLabel}</button>
        {children}
        <label className="flex h-8 w-[220px] items-center gap-2 rounded-md border border-line px-2.5 text-ink-2 focus-within:border-accent">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3" />
          <Search size={14} />
        </label>
      </div>
    </header>
  );
}

export function NotebooksPane({ setView, notebookShare, onOpenNote }: { setView(v: View): void; notebookShare?: NotebookShareHook; onOpenNote?(guid: string): void }) {
  const data = useLiveQuery(async () => ({ notebooks: await db.notebooks.toArray(), notes: await db.notes.filter((n) => n.active).toArray(), shortcuts: await repo.getShortcuts() }), []);
  const { prompt, confirm, toast } = useDialogs();
  const safe = useSafe();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<NbSort>('name');
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [openNb, setOpenNb] = useState<Set<string>>(new Set());
  const toggleNb = (g: string) => setOpenNb((c) => { const n = new Set(c); if (n.has(g)) n.delete(g); else n.add(g); return n; });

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
    sort === 'updated' ? stat(b).updated - stat(a).updated : sort === 'created' ? b.created - a.created : sort === 'count' ? stat(b).count - stat(a).count : a.name.localeCompare(b.name, 'ko');

  const s = q.trim().toLowerCase();
  const shown = (data?.notebooks ?? []).filter((n) => !s || n.name.toLowerCase().includes(s) || (n.stack ?? '').toLowerCase().includes(s));
  const stacks = [...new Set(shown.map((n) => n.stack).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, 'ko'));
  const loose = shown.filter((n) => !n.stack).sort(cmp);
  const isShortcut = (kind: 'notebook' | 'stack', id: string) => !!data?.shortcuts.some((x) => x.kind === kind && x.id === id);

  const menu = (nb: Notebook) => [
    { label: '새 노트 추가', onSelect: async () => { const n = await safe(() => repo.createNote(nb.guid)); if (n) { if (onOpenNote) onOpenNote(n.guid); else setView({ type: 'notebook', guid: nb.guid }); } } },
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

  const notesOf = (g: string) => (data?.notes ?? []).filter((n) => n.notebookGuid === g).sort((a, b) => b.updated - a.updated);
  const row = (nb: Notebook, depth: number) => (
    <Fragment key={nb.guid}>
    <tr className="group border-b border-line/60 hover:bg-surface/60">
      <td className={td} style={{ paddingLeft: 6 + depth * 22 }}>
        <div className="flex min-w-0 items-center gap-1">
        <button onClick={() => toggleNb(nb.guid)} aria-expanded={openNb.has(nb.guid)} aria-label={openNb.has(nb.guid) ? `'${nb.name}' 노트 접기` : `'${nb.name}' 노트 펼치기`} className="shrink-0 rounded p-0.5 text-ink-2 hover:bg-surface">{openNb.has(nb.guid) ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>
        <button onClick={() => setView({ type: 'notebook', guid: nb.guid })} className="flex min-w-0 items-center gap-2 text-left font-medium text-ink hover:underline">
          <BookOpen size={15} className="shrink-0 text-ink-2" />
          <span className="truncate">{nb.name}</span>
          <span className="shrink-0 text-[12px] font-normal text-ink-3">{stat(nb).count}</span>
          {nb.isDefault && <span className="shrink-0 rounded bg-surface px-1.5 text-[11px] font-normal text-ink-2">기본</span>}
          {isShortcut('notebook', nb.guid) && <Star size={12} className="shrink-0 fill-current text-primary" aria-label="바로가기" />}
        </button>
        </div>
      </td>
      <td className={`${td} text-ink-2`}>{stat(nb).count.toLocaleString('ko-KR')}</td>
      <td className={`${td} text-ink-2`}>{relTime(stat(nb).updated)}</td>
      <td className={`${td} text-ink-2`}>{notebookShare?.isShared(nb.guid) ? <span className="flex items-center gap-1"><Users size={13} /> 공유 중</span> : '나만'}</td>
      <td className="w-10 pr-2 text-right"><div className="opacity-60 group-hover:opacity-100 focus-within:opacity-100"><Menu items={menu(nb)} label={`'${nb.name}' 작업`} /></div></td>
    </tr>
    {openNb.has(nb.guid) && notesOf(nb.guid).map((n) => (
      <tr key={n.guid} className="border-b border-line/40 hover:bg-surface/60">
        <td className={td} style={{ paddingLeft: 34 + depth * 22 }}>
          <button onClick={() => (onOpenNote ? onOpenNote(n.guid) : setView({ type: 'notebook', guid: nb.guid }))} className="flex min-w-0 items-center gap-2 text-left text-ink hover:underline">
            <FileText size={14} className="shrink-0 text-ink-3" /><span className="truncate">{n.title || '제목 없음'}</span>
          </button>
        </td>
        <td className={`${td} text-ink-3`}>–</td>
        <td className={`${td} text-ink-2`}>{relTime(n.updated)}</td>
        <td className={`${td} text-ink-2`}>나만</td>
        <td />
      </tr>
    ))}
    {openNb.has(nb.guid) && !stat(nb).count && <tr className="border-b border-line/40"><td colSpan={5} className={`${td} text-ink-3`} style={{ paddingLeft: 34 + depth * 22 }}>노트가 없어요</td></tr>}
    </Fragment>
  );

  const add = async () => {
    const n = await prompt({ title: '새 노트북', label: '이름' });
    if (!n) return;
    const nb = await safe(() => repo.createNotebook(n));
    if (nb) toast(`'${nb.name}' 노트북을 만들었습니다.`);
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-editor">
      <PaneHeader icon={<BookPlus size={15} />} title="노트북" count={data?.notebooks.length ?? 0} q={q} setQ={setQ} placeholder="노트북 찾기" onAdd={add} addLabel="새 노트북">
        <Menu label="노트북 정렬" trigger={<span className="flex items-center gap-1 px-2 text-[12px]">정렬 · {NB_SORT_LABEL[sort]} <ChevronDown size={12} /></span>}
          items={(Object.keys(NB_SORT_LABEL) as NbSort[]).map((k) => ({ label: (k === sort ? '✓ ' : '   ') + NB_SORT_LABEL[k], onSelect: () => setSort(k) }))} />
      </PaneHeader>
      <div className="flex-1 overflow-y-auto px-5 pb-5 pt-2">
        <div className={`${shown.length ? 'min-h-full' : ''} rounded-xl bg-app px-1.5 pb-1.5 ring-1 ring-line/60`}>
        <table className="w-full table-fixed [&_tbody_tr]:bg-editor">
          <colgroup><col /><col className="w-[90px]" /><col className="w-[120px]" /><col className="w-[110px]" /><col className="w-10" /></colgroup>
          <thead className="sticky top-0 z-[1] bg-app"><tr><th className={th}>이름</th><th className={th}>노트</th><th className={th}>수정</th><th className={th}>공유</th><th /></tr></thead>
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
        </div>
        {!shown.length && <div className="py-16 text-center text-[14px] text-ink-3">{data?.notebooks.length ? '맞는 노트북이 없습니다' : '노트북이 없습니다'}</div>}
      </div>
    </div>
  );
}

type TagSort = 'name' | 'count' | 'used';
const TAG_SORT_LABEL: Record<TagSort, string> = { name: '이름', count: '노트 수', used: '마지막 사용' };
interface TagCols { notes: boolean; sub: boolean; used: boolean; hierarchy: boolean }
const DEFAULT_COLS: TagCols = { notes: true, sub: true, used: true, hierarchy: true };
/** color: undefined = 거르지 않음, null = 색 없는 태그 */
interface TagFilter { color: TagColor | null | undefined; parent: 'top' | 'child' | null; empty: boolean }

export function TagsPane({ setView }: { setView(v: View): void }) {
  const data = useLiveQuery(async () => ({ tags: await db.tags.toArray(), notes: await db.notes.filter((n) => n.active && n.tagGuids.length > 0).toArray(), shortcuts: await repo.getShortcuts() }), []);
  const { prompt, confirm } = useDialogs();
  const safe = useSafe();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<TagSort>('name');
  const [layout, setLayoutRaw] = useState<'groups' | 'table'>(() => (localStorage.getItem('sn.tags.layout') === 'groups' ? 'groups' : 'table'));
  const setLayout = (l: 'groups' | 'table') => { setLayoutRaw(l); localStorage.setItem('sn.tags.layout', l); };
  const [cols, setColsRaw] = useState<TagCols>(() => { try { return { ...DEFAULT_COLS, ...JSON.parse(localStorage.getItem('sn.tags.cols') ?? '{}') }; } catch { return DEFAULT_COLS; } });
  const setCols = (c: TagCols) => { setColsRaw(c); localStorage.setItem('sn.tags.cols', JSON.stringify(c)); };
  const [tf, setTf] = useState<TagFilter>({ color: undefined, parent: null, empty: false });
  const [creating, setCreating] = useState(false);
  const [colorFor, setColorFor] = useState<Tag | null>(null);
  const tags = data?.tags ?? [];
  const { count, lastUsed } = useMemo(() => {
    const m = new Map<string, number>();
    const last = new Map<string, number>();
    for (const n of data?.notes ?? []) for (const g of n.tagGuids) { m.set(g, (m.get(g) ?? 0) + 1); last.set(g, Math.max(last.get(g) ?? 0, n.updated)); }
    return { count: m, lastUsed: last };
  }, [data]);
  const subCount = (g: string) => tags.filter((x) => x.parentGuid === g).length;
  const passes = (t: Tag) => (tf.color === undefined || (t.color ?? null) === tf.color) && (tf.parent == null || (tf.parent === 'top' ? !t.parentGuid : !!t.parentGuid)) && (!tf.empty || !count.get(t.guid));
  const tfCount = Number(tf.color !== undefined) + Number(tf.parent != null) + Number(tf.empty);
  const byGuid = new Map(tags.map((t) => [t.guid, t]));
  const path = (t: Tag) => {
    const out: string[] = [];
    let p = t.parentGuid ? byGuid.get(t.parentGuid) : undefined;
    while (p && out.length < 10) { out.unshift(p.name); p = p.parentGuid ? byGuid.get(p.parentGuid) : undefined; }
    return out.join(' › ');
  };
  const s = q.trim().toLowerCase();
  // 찾으면 맞은 태그의 상위 태그도 같이 보여 준다 (Evernote 태그 화면처럼)
  const match = new Set(tags.filter((t) => (!s || t.name.toLowerCase().includes(s)) && passes(t)).map((t) => t.guid));
  if ((s || tfCount) && cols.hierarchy) for (const g of [...match]) { let p = byGuid.get(g)?.parentGuid; while (p && !match.has(p)) { match.add(p); p = byGuid.get(p)?.parentGuid ?? null; } }
  const cmp = (a: Tag, b: Tag) => (sort === 'count' ? (count.get(b.guid) ?? 0) - (count.get(a.guid) ?? 0) : sort === 'used' ? (lastUsed.get(b.guid) ?? 0) - (lastUsed.get(a.guid) ?? 0) : 0) || a.name.localeCompare(b.name, 'ko');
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
  if (cols.hierarchy) walk(null, 0);
  else for (const t of tags.filter((x) => match.has(x.guid)).sort(cmp)) tree.push({ t, depth: 0 });
  // 고아(상위가 지워진) 태그
  if (cols.hierarchy) for (const t of tags) if (match.has(t.guid) && t.parentGuid && !byGuid.has(t.parentGuid) && !tree.some((x) => x.t.guid === t.guid)) tree.push({ t, depth: 0 });

  // 묶음 보기: 첫 글자로
  const groups = new Map<string, Tag[]>();
  for (const t of tags.filter((x) => match.has(x.guid)).sort(cmp)) {
    const k = firstLetter(t.name);
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  const groupKeys = [...groups.keys()].sort((a, b) => a.localeCompare(b, 'ko'));

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-editor">
      <PaneHeader icon={<TagIcon size={15} />} title="태그" count={tags.length} q={q} setQ={setQ} placeholder="태그 찾기" addLabel="새 태그"
        onAdd={() => setCreating(true)}>
        <div className="flex rounded-full bg-surface p-0.5 text-[12px]" role="tablist" aria-label="보기">
          {(['table', 'groups'] as const).map((l) => <button key={l} role="tab" aria-selected={layout === l} onClick={() => setLayout(l)} className={`h-7 rounded-full px-3 ${layout === l ? 'bg-editor font-semibold text-ink shadow-sm' : 'text-ink-2'}`}>{l === 'groups' ? '묶음' : '표'}</button>)}
        </div>
        <Menu label={tfCount ? `태그 필터 ${tfCount}개` : '태그 필터'} trigger={<span className="relative flex items-center px-1"><Filter size={16} />{tfCount > 0 && <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-on-primary">{tfCount}</span>}</span>}
          items={[
            { label: (tf.color === null ? '✓ ' : '   ') + '색: 없음', onSelect: () => setTf({ ...tf, color: tf.color === null ? undefined : null }) },
            ...TAG_COLORS.map((c) => ({ label: (tf.color === c.id ? '✓ ' : '   ') + `색: ${c.label}`, onSelect: () => setTf({ ...tf, color: tf.color === c.id ? undefined : c.id }) })),
            { label: (tf.parent === 'top' ? '✓ ' : '   ') + '맨 위 태그만', separatorBefore: true, onSelect: () => setTf({ ...tf, parent: tf.parent === 'top' ? null : 'top' }) },
            { label: (tf.parent === 'child' ? '✓ ' : '   ') + '하위 태그만', onSelect: () => setTf({ ...tf, parent: tf.parent === 'child' ? null : 'child' }) },
            { label: (tf.empty ? '✓ ' : '   ') + '노트가 없는 태그만', separatorBefore: true, onSelect: () => setTf({ ...tf, empty: !tf.empty }) },
            ...(tfCount ? [{ label: '필터 지우기', separatorBefore: true, onSelect: () => setTf({ color: undefined, parent: null, empty: false }) }] : []),
          ]} />
        <Menu label="보일 열" trigger={<span className="flex items-center px-1"><Eye size={16} /></span>}
          items={[
            { label: (cols.notes ? '✓ ' : '   ') + '노트 수', onSelect: () => setCols({ ...cols, notes: !cols.notes }) },
            { label: (cols.sub ? '✓ ' : '   ') + '하위 태그', onSelect: () => setCols({ ...cols, sub: !cols.sub }) },
            { label: (cols.used ? '✓ ' : '   ') + '마지막 사용', onSelect: () => setCols({ ...cols, used: !cols.used }) },
            { label: (cols.hierarchy ? '✓ ' : '   ') + '계층으로 보기', separatorBefore: true, onSelect: () => setCols({ ...cols, hierarchy: !cols.hierarchy }) },
          ]} />
        <Menu label="태그 정렬" trigger={<span className="flex items-center gap-1 px-2 text-[12px]">정렬 · {TAG_SORT_LABEL[sort]} <ChevronDown size={12} /></span>}
          items={(Object.keys(TAG_SORT_LABEL) as TagSort[]).map((k) => ({ label: (k === sort ? '✓ ' : '   ') + TAG_SORT_LABEL[k], onSelect: () => setSort(k) }))} />
      </PaneHeader>
      <div className="flex-1 overflow-y-auto px-5 pb-5 pt-2">
        {!match.size && (tags.length ? <div className="py-16 text-center text-[14px] text-ink-3">맞는 태그가 없습니다</div> : (
          <div className="flex flex-col items-center py-20 text-center">
            <EmptyNotesArt className="h-[124px] w-[156px] shrink-0" />
            <p className="mt-4 text-[15px] font-semibold text-ink">아직 태그가 없어요</p>
            <p className="mt-1 text-[13px] text-ink-2">노트 아래쪽이나 본문의 #태그로 붙일 수 있습니다.</p>
            <button onClick={() => setCreating(true)} className="mt-2 flex items-center gap-1 text-[14px] font-semibold text-link hover:underline"><TagIcon size={14} /> 첫 태그 만들기</button>
          </div>
        ))}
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
          <div className="min-h-full rounded-xl bg-app px-1.5 pb-1.5 ring-1 ring-line/60">
          <table className="w-full table-fixed [&_tbody_tr]:bg-editor">
            <colgroup><col />{cols.notes && <col className="w-[90px]" />}{cols.sub && <col className="w-[90px]" />}{cols.used && <col className="w-[120px]" />}<col className="w-10" /></colgroup>
            <thead className="sticky top-0 z-[1] bg-app"><tr><th className={th}>이름</th>{cols.notes && <th className={th}>노트</th>}{cols.sub && <th className={th}>하위 태그</th>}{cols.used && <th className={th}>마지막 사용</th>}<th /></tr></thead>
            <tbody>
              {tree.map(({ t, depth }) => (
                <tr key={t.guid} className="group border-b border-line/60 hover:bg-surface/60">
                  <td className={td} style={{ paddingLeft: 12 + depth * 22 }}>{tagButton(t)}</td>
                  {cols.notes && <td className={`${td} tabular-nums text-ink-2`}>{count.get(t.guid) ?? 0}</td>}
                  {cols.sub && <td className={`${td} tabular-nums text-ink-2`}>{subCount(t.guid) || '–'}</td>}
                  {cols.used && <td className={`${td} text-ink-2`}>{lastUsed.get(t.guid) ? relTime(lastUsed.get(t.guid)!) : '–'}</td>}
                  <td className="w-10 pr-2 text-right"><div className="opacity-60 group-hover:opacity-100 focus-within:opacity-100"><Menu items={menu(t)} label={`'${t.name}' 작업`} /></div></td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </div>
      {creating && <NewTagDialog tags={tags} onClose={() => setCreating(false)} onCreate={async (name, parent, color) => {
        const t = await safe(() => repo.createTag(name, parent));
        if (t && color) await safe(() => repo.setTagColor(t.guid, color));
        if (t) setCreating(false);
      }} />}
      {colorFor && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center sn-backdrop p-4" role="dialog" aria-label={`'${colorFor.name}' 태그 색`} onMouseDown={(e) => e.target === e.currentTarget && setColorFor(null)} onKeyDown={(e) => e.key === 'Escape' && setColorFor(null)}>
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

/** 새 태그 — 이름 · 상위 태그 · 색 (Evernote 'Create tag' 창) */
function NewTagDialog({ tags, onCreate, onClose }: { tags: Tag[]; onCreate(name: string, parent: string | null, color: TagColor | null): void; onClose(): void }) {
  const [name, setName] = useState('');
  const [parent, setParent] = useState<string>('');
  const [color, setColor] = useState<TagColor | null>(null);
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center sn-backdrop p-4 backdrop-blur-[2px]" role="dialog" aria-label="새 태그" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <form className="w-full max-w-[440px] rounded-2xl bg-app p-6 text-ink shadow-pop" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onCreate(name.trim(), parent || null, color); }}>
        <div className="mb-4 flex items-center"><h2 className="flex-1 text-[17px] font-semibold">새 태그</h2><button type="button" aria-label="닫기" onClick={onClose} className="rounded-md p-1 text-ink-2 hover:bg-surface"><X size={18} /></button></div>
        <label className="mb-1 block text-[13px] text-ink-2" htmlFor="nt-name">태그 이름</label>
        <input id="nt-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="태그 이름" className="mb-4 h-9 w-full rounded-md border border-line bg-editor px-3 text-[14px] outline-none focus:border-accent" />
        <label className="mb-1 block text-[13px] text-ink-2" htmlFor="nt-parent">상위 태그</label>
        <select id="nt-parent" value={parent} onChange={(e) => setParent(e.target.value)} className="mb-4 h-9 w-full rounded-md border border-line bg-editor px-2 text-[14px] outline-none focus:border-accent">
          <option value="">없음 (맨 위)</option>
          {[...tags].sort((a, b) => a.name.localeCompare(b.name, 'ko')).map((t) => <option key={t.guid} value={t.guid}>{t.name}</option>)}
        </select>
        <div className="mb-1 text-[13px] text-ink-2">태그 색</div>
        <TagColorPicker value={color} onPick={setColor} />
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-9 rounded-full border border-line px-4 text-[13px] font-medium hover:bg-surface">취소</button>
          <button type="submit" disabled={!name.trim()} className="h-9 rounded-full bg-primary px-4 text-[13px] font-semibold text-on-primary disabled:opacity-40">만들기</button>
        </div>
      </form>
    </div>
  );
}
