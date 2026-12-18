/**
 * 설정 화면 조각 (실물 Evernote 휴대폰 '설정', 드라이브 기록 21~59):
 * 줄 = 왼쪽 선 아이콘 + 이름(굵게) + 회색 설명 / 오른쪽 회색 현재값 ›, 또는 토글, 또는 강조색 ✓.
 * 구분선은 글자 시작점부터. 묶음 제목은 회색 작은 글자.
 */
import { type ReactNode } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { Check, ChevronRight } from 'lucide-react-native';
import { useTheme } from '../lib/theme';

export function SettingRow({ icon, label, detail, value, onPress, toggle, onToggle, checked, danger, disabled, accent }: {
  icon?: ReactNode;
  label: string;
  /** 이름 아래 회색 설명 */
  detail?: string;
  /** 오른쪽 회색 현재값 */
  value?: string;
  onPress?(): void;
  /** 있으면 오른쪽이 토글 */
  toggle?: boolean;
  onToggle?(on: boolean): void;
  /** 고르기 목록: 오른쪽 ✓ */
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  /** 글자를 강조색으로 (예: 지금 동기화) */
  accent?: boolean;
}) {
  const t = useTheme();
  const isToggle = toggle !== undefined;
  const color = danger ? t.danger : accent ? t.accent : t.ink;
  const press = isToggle ? () => onToggle?.(!toggle) : onPress;
  return (
    <Pressable
      onPress={press}
      disabled={disabled || !press}
      accessibilityRole={isToggle ? 'switch' : 'button'}
      accessibilityState={{ checked: isToggle ? toggle : checked, disabled }}
      accessibilityLabel={label}
      style={({ pressed }) => [st.row, { opacity: disabled ? 0.4 : 1 }, pressed && { backgroundColor: t.surface }]}
    >
      {icon ? <View style={st.icon}>{icon}</View> : null}
      <View style={[st.body, { borderBottomColor: t.line }]}>
        <View style={{ flex: 1, paddingVertical: detail ? 10 : 0 }}>
          <Text style={[st.label, { color, fontWeight: detail ? '600' : '400' }]} numberOfLines={1}>{label}</Text>
          {detail ? <Text style={[st.detail, { color: t.ink3 }]}>{detail}</Text> : null}
        </View>
        {value ? <Text style={[st.value, { color: t.ink3 }]} numberOfLines={1}>{value}</Text> : null}
        {isToggle ? (
          <Switch value={toggle} onValueChange={(on) => onToggle?.(on)} disabled={disabled}
            trackColor={{ true: t.accent, false: t.line }} thumbColor="#fff" />
        ) : checked !== undefined ? (
          checked ? <Check size={20} color={t.accent} /> : null
        ) : onPress && !danger && !accent ? <ChevronRight size={18} color={t.ink3} /> : null}
      </View>
    </Pressable>
  );
}

/** 회색 묶음 제목 */
export function SettingGroup({ title }: { title: string }) {
  const t = useTheme();
  return <Text style={[st.group, { color: t.ink3 }]}>{title}</Text>;
}

/** 목록 아래 회색 설명 */
export function SettingNote({ children }: { children: string }) {
  const t = useTheme();
  return <Text style={[st.note, { color: t.ink3 }]}>{children}</Text>;
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingLeft: 16, minHeight: 50 },
  icon: { width: 24, marginRight: 14, alignItems: 'center' },
  body: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 50, paddingRight: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  label: { fontSize: 16 },
  detail: { fontSize: 13, marginTop: 2, lineHeight: 18 },
  value: { fontSize: 15, maxWidth: 150 },
  group: { fontSize: 13, fontWeight: '600', paddingHorizontal: 16, paddingTop: 22, paddingBottom: 6 },
  note: { fontSize: 13, lineHeight: 19, paddingHorizontal: 16, paddingTop: 8 },
});
