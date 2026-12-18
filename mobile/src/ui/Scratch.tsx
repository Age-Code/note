/** 스크래치 패드 위젯 (홈·내 위젯): 연노랑 메모지. 웹 홈과 같은 공용 설정(pref 'scratch')에 0.6초 뒤 저장, 첫 줄이 노트 제목 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View, type ViewStyle } from 'react-native';
import { Eraser, FilePlus2, MoreHorizontal } from 'lucide-react-native';
import { scratchToDoc } from '@core/home';
import { createNote, getPref, setPref, useVersion } from '../lib/store';
import { useTheme } from '../lib/theme';
import { IconBtn, openNote } from './kit';
import { safe, sheet, toast } from './dialogs';

/** 스크래치 패드: 웹 홈과 같은 공용 설정(pref 'scratch')에 0.6초 뒤 저장. 첫 줄이 노트 제목 */
export function Scratch({ style }: { style?: ViewStyle }) {
  const v = useVersion();
  const t = useTheme();
  const stored = useMemo(() => getPref<{ text?: string }>('scratch')?.text ?? '', [v]);
  const [text, setText] = useState(stored);
  const editing = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { if (!editing.current) setText(stored); }, [stored]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const saveNow = (value: string) => { clearTimeout(timer.current); editing.current = false; safe(() => setPref('scratch', { text: value })); };
  const change = (value: string) => {
    setText(value);
    editing.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => saveNow(value), 600);
  };
  const toNote = () => {
    const body = text.trim();
    if (!body) return;
    const [first, ...rest] = body.split('\n');
    const n = safe(() => createNote(undefined, { title: first.slice(0, 120), content: scratchToDoc(rest.join('\n').trim()) }));
    if (!n) return;
    saveNow('');
    setText('');
    toast('스크래치 패드를 노트로 만들었습니다.');
    openNote(n.guid);
  };
  const clear = () => { saveNow(''); setText(''); };
  const menu = () => sheet([
    { label: '노트로 전환', icon: <FilePlus2 size={19} color={t.ink} />, disabled: !text.trim(), onPress: toNote },
    { label: '스크래치 패드 지우기', icon: <Eraser size={19} color={t.ink} />, disabled: !text.trim(), onPress: clear },
  ]);
  return (
    <View style={[st.scratchWrap, style]}>
      <View style={st.scratchHead}>
        <Text style={[st.scratchTitle, { color: t.ink }]}>스크래치 패드</Text>
        <IconBtn label="스크래치 패드 메뉴" onPress={menu}><MoreHorizontal size={20} color={t.ink} /></IconBtn>
      </View>
      <TextInput
        value={text}
        onChangeText={change}
        onBlur={() => { if (editing.current) saveNow(text); }}
        multiline
        placeholder="작성을 시작하세요..."
        placeholderTextColor={t.ink2}
        accessibilityLabel="스크래치 패드 내용"
        style={[st.scratch, { color: t.ink, backgroundColor: t.scratch }]}
      />
    </View>
  );
}

const st = StyleSheet.create({
  scratchWrap: { paddingHorizontal: 16 },
  scratchHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  scratchTitle: { fontSize: 16, fontWeight: '700' },
  scratch: { height: 155, borderRadius: 4, padding: 12, fontSize: 15, lineHeight: 21, textAlignVertical: 'top' },
});
