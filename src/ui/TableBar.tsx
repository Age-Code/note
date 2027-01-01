/** 커서가 표 안에 있을 때 툴바 아래에 뜨는 표 편집 줄 */
import type { Editor } from '@tiptap/react';
import { currentTableFiltered, currentTableFreeze, inTable } from './tableTools';
import { useDialogs } from './dialogs';

export function TableBar({ editor }: { editor: Editor }) {
  const { prompt, toast } = useDialogs();
  const c = () => editor.chain().focus();
  const filter = currentTableFiltered(editor.state);
  const frozen = currentTableFreeze(editor.state) ?? 0;
  const sort = (dir: 'asc' | 'desc') => {
    if (!inTable(editor.state)) return toast('정렬할 표의 열에 커서를 두세요.');
    if (!c().sortTableByColumn(dir).run()) toast('세로로 합친 칸이 있는 표는 정렬할 수 없습니다. 먼저 칸을 나누세요.');
  };
  const askFilter = async () => {
    const text = await prompt({ title: '이 열로 행 거르기', label: '찾을 글 (이 글이 든 행만 보입니다. 노트 내용은 바뀌지 않음)', initial: filter?.text ?? '', confirmText: '거르기' });
    if (text == null) return;
    c().filterTableColumn(text).run();
  };
  const items: [string, () => unknown, string?][] = [
    ['위에 행', () => c().addRowBefore().run()],
    ['아래에 행', () => c().addRowAfter().run()],
    ['왼쪽에 열', () => c().insertTableColumn('before').run()],
    ['오른쪽에 열', () => c().insertTableColumn('after').run()],
    ['행 삭제', () => c().deleteRow().run()],
    ['열 삭제', () => c().deleteColumn().run()],
    ['크기 처음대로', () => c().resetTableSize().run(), '끌어서 바꾼 열 너비와 행 높이를 처음대로 돌립니다. 칸의 경계를 끌면 크기가 바뀝니다'],
    ['머리글 행', () => c().toggleHeaderRow().run()],
    ['셀 합치기·나누기', () => c().mergeOrSplit().run()],
    ['↑ 오름차순', () => sort('asc'), '이 열 기준 오름차순 정렬'],
    ['↓ 내림차순', () => sort('desc'), '이 열 기준 내림차순 정렬'],
    ['필터', () => void askFilter(), '이 열에 특정 글이 든 행만 보기'],
    [frozen ? `열 고정 해제 (${frozen}열)` : '여기까지 열 고정', () => c().toggleTableFreeze().run(), frozen ? '고정한 열을 풉니다' : '이 열까지 왼쪽에 고정합니다. 표를 가로로 넘겨도 계속 보입니다'],
  ];
  return (
    <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-1 border-b border-line bg-panel px-3 text-[12px]" role="toolbar" aria-label="표 편집">
      <span className="mr-1 shrink-0 font-semibold text-ink-3">표</span>
      {items.map(([label, run, title]) => (
        <button key={label} type="button" title={title} onMouseDown={(e) => e.preventDefault()} onClick={run} className="h-7 shrink-0 rounded px-2 text-ink-2 hover:bg-surface hover:text-ink">
          {label}
        </button>
      ))}
      {filter && (
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => c().filterTableColumn(null).run()} className="h-7 shrink-0 rounded bg-surface px-2 text-accent hover:text-ink" title="필터 해제">
          필터 해제 ‘{filter.text}’
        </button>
      )}
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => c().deleteTable().run()} className="h-7 shrink-0 rounded px-2 text-danger hover:bg-surface">
        표 삭제
      </button>
    </div>
  );
}
