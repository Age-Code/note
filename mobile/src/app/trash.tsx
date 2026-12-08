/** 휴지통: 눌러서 복원·영구 삭제, 비우기 */
import { useMemo } from 'react';
import { View } from 'react-native';
import { Trash2 } from 'lucide-react-native';
import { emptyTrash, expungeNote, restoreNote, trashedNotes, useVersion } from '../lib/store';
import { useTheme } from '../lib/theme';
import { CountLabel, Empty, Header, IconBtn, NoteList } from '../ui/kit';
import { confirm, sheet, toast } from '../ui/dialogs';

export default function TrashScreen() {
  const v = useVersion();
  const t = useTheme();
  const notes = useMemo(() => trashedNotes().sort((a, b) => (b.deleted ?? 0) - (a.deleted ?? 0)), [v]);
  const empty = async () => {
    if (await confirm({ title: '휴지통 비우기', message: `노트 ${notes.length}개를 영구 삭제합니다. 되돌릴 수 없습니다.`, ok: '비우기', danger: true })) emptyTrash();
  };
  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <Header back title="휴지통" right={notes.length ? <IconBtn label="휴지통 비우기" onPress={empty}><Trash2 size={20} color={t.danger} /></IconBtn> : null} />
      <NoteList
        notes={notes}
        trash
        showNotebook
        header={notes.length ? <CountLabel>{`노트 ${notes.length}개 · 눌러서 복원`}</CountLabel> : null}
        empty={<Empty icon={<Trash2 size={40} color={t.ink3} />} title="휴지통이 비어 있습니다" />}
        onPress={(n) =>
          sheet(
            [
              { label: '복원', onPress: () => { restoreNote(n.guid); toast('복원했습니다'); } },
              { label: '영구 삭제', danger: true, onPress: async () => { if (await confirm({ title: '영구 삭제', message: '되돌릴 수 없습니다.', ok: '삭제', danger: true })) expungeNote(n.guid); } },
            ],
            n.title || '제목 없음',
          )
        }
      />
    </View>
  );
}
