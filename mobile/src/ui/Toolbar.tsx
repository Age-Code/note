/**
 * 키보드 바로 위 서식 툴바 (명세 ⑤ 3-3·7-6: 가로로 밀어 넘기는 줄).
 * 넣기(+)와 사진, 자주 쓰는 것(체크리스트·목록·굵게…)을 앞에, 맨 끝은 키보드 내리기.
 */
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import {
  Bold, Camera, ChevronDown, Code, Heading1, Heading2, Image as ImageIcon, Indent, Italic, Link, List, ListChecks, ListOrdered,
  Minus, Outdent, Paperclip, Plus, Quote, Sparkles, SquareCode, Strikethrough, Table, Underline,
} from 'lucide-react-native';
import { useEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import type { ActiveState, Command } from '../editor/protocol';
import { useBottomGap } from '../lib/keyboard';
import { useTheme } from '../lib/theme';

export type ToolAction = Command | 'link' | 'image' | 'camera' | 'file' | 'ai' | 'more';

export function Toolbar({ active, onAction, ai }: { active: ActiveState | null; onAction(a: ToolAction): void; ai?: boolean }) {
  const t = useTheme();
  const gap = useBottomGap();
  const row = useRef<ComponentRef<typeof ScrollView>>(null);
  const inTable = !!active?.table;
  // 표에 들어가면 맨 앞으로 온 표 단추가 보이게
  useEffect(() => { if (inTable) row.current?.scrollTo({ x: 0, animated: true }); }, [inTable]);
  const btn = (a: ToolAction, icon: (c: string) => ReactNode, label: string, on?: boolean) => (
    <Pressable
      key={a}
      onPress={() => onAction(a)}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!on }}
      style={({ pressed }) => [s.btn, (on || pressed) && { backgroundColor: on ? t.surface : t.chip }]}
    >
      {icon(on ? t.primary : t.ink2)}
    </Pressable>
  );
  const a = active;
  // 표 안에서는 맨 앞으로 옮겨 행·열·칸 크기 메뉴를 연다
  const table = btn('table', (c) => <Table size={20} color={c} />, a?.table ? '표 편집 (행·열 추가, 칸 크기)' : '표 넣기', a?.table);
  return (
    <View style={[s.wrap, { backgroundColor: t.panel, borderTopColor: t.line, paddingBottom: gap }]}>
    <View style={s.bar}>
      <ScrollView ref={row} horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={s.row}>
        {a?.table ? table : null}
        {ai ? btn('ai', (c) => <Sparkles size={20} color={c === t.ink2 ? t.primary : c} />, 'AI 편집') : null}
        {btn('more', (c) => <Plus size={21} color={c} />, '더 넣기 (사진·파일·노트 링크·언급·토글·콜아웃·목차·수식)')}
        {btn('image', (c) => <ImageIcon size={20} color={c} />, '사진 넣기')}
        {btn('taskList', (c) => <ListChecks size={21} color={c} />, '체크리스트', a?.taskList)}
        {btn('bulletList', (c) => <List size={21} color={c} />, '글머리 목록', a?.bulletList)}
        {btn('orderedList', (c) => <ListOrdered size={21} color={c} />, '번호 목록', a?.orderedList)}
        {btn('bold', (c) => <Bold size={20} color={c} />, '굵게', a?.bold)}
        {btn('italic', (c) => <Italic size={20} color={c} />, '기울임', a?.italic)}
        {btn('underline', (c) => <Underline size={20} color={c} />, '밑줄', a?.underline)}
        {btn('strike', (c) => <Strikethrough size={20} color={c} />, '취소선', a?.strike)}
        {btn('h1', (c) => <Heading1 size={21} color={c} />, '큰 제목', a?.h1)}
        {btn('h2', (c) => <Heading2 size={21} color={c} />, '중간 제목', a?.h2)}
        {btn('link', (c) => <Link size={20} color={c} />, '링크', a?.link)}
        {btn('camera', (c) => <Camera size={20} color={c} />, '사진 찍어 넣기')}
        {btn('file', (c) => <Paperclip size={20} color={c} />, '파일 넣기')}
        {btn('blockquote', (c) => <Quote size={20} color={c} />, '인용', a?.blockquote)}
        {btn('code', (c) => <Code size={20} color={c} />, '인라인 코드', a?.code)}
        {btn('codeBlock', (c) => <SquareCode size={20} color={c} />, '코드 블록', a?.codeBlock)}
        {a?.table ? null : table}
        {btn('hr', (c) => <Minus size={20} color={c} />, '구분선')}
        {btn('outdent', (c) => <Outdent size={20} color={c} />, '내어쓰기')}
        {btn('indent', (c) => <Indent size={20} color={c} />, '들여쓰기')}
      </ScrollView>
      <View style={[s.sep, { backgroundColor: t.line }]} />
      {btn('blur', (c) => <ChevronDown size={22} color={c} />, '키보드 내리기')}
    </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { borderTopWidth: StyleSheet.hairlineWidth },
  bar: { flexDirection: 'row', alignItems: 'center', height: 48 },
  row: { alignItems: 'center', paddingHorizontal: 6, gap: 2 },
  btn: { width: 42, height: 40, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  sep: { width: StyleSheet.hairlineWidth, height: 28 },
});
