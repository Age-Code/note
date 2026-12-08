/** 커서가 표 안에 있을 때 툴바 아래에 뜨는 표 편집 줄 */
import type { Editor } from '@tiptap/react';

export function TableBar({ editor }: { editor: Editor }) {
  const c = () => editor.chain().focus();
  const items: [string, () => boolean][] = [
    ['위에 행', () => c().addRowBefore().run()],
    ['아래에 행', () => c().addRowAfter().run()],
    ['왼쪽에 열', () => c().addColumnBefore().run()],
    ['오른쪽에 열', () => c().addColumnAfter().run()],
    ['행 삭제', () => c().deleteRow().run()],
    ['열 삭제', () => c().deleteColumn().run()],
    ['머리글 행', () => c().toggleHeaderRow().run()],
    ['셀 합치기·나누기', () => c().mergeOrSplit().run()],
  ];
  return (
    <div className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-line bg-panel px-3 text-[12px]" role="toolbar" aria-label="표 편집">
      <span className="mr-1 shrink-0 font-semibold text-ink-3">표</span>
      {items.map(([label, run]) => (
        <button key={label} type="button" onMouseDown={(e) => e.preventDefault()} onClick={run} className="h-7 shrink-0 rounded px-2 text-ink-2 hover:bg-surface hover:text-ink">
          {label}
        </button>
      ))}
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => c().deleteTable().run()} className="ml-auto h-7 shrink-0 rounded px-2 text-danger hover:bg-surface">
        표 삭제
      </button>
    </div>
  );
}
