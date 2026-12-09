/** 노트 ⋯ › '홈에 고정': 홈에 그 노트를 보여 주는 '고정 노트' 위젯을 더한다 (이미 있으면 그대로) */
import { db } from '../../db/db';
import { repo } from '../../db/repo';
import { PREF_GUIDS } from '../../core/templates';
import { addWidget, normalizeLayout } from '../../core/home';

export async function pinToHome(noteGuid: string) {
  const layout = normalizeLayout((await db.prefs.get(PREF_GUIDS.home))?.value);
  if (layout.widgets.some((w) => w.type === 'pinned' && w.noteGuid === noteGuid)) return;
  const added = addWidget(layout, 'pinned');
  const last = added.widgets[added.widgets.length - 1];
  await repo.setPref('home', { ...added, widgets: [...added.widgets.slice(0, -1), { ...last, noteGuid }] });
}
