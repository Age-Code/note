/**
 * 실물 Evernote 휴대폰 앱의 머리줄: 왼쪽 프로필 동그라미(또는 ‹ 뒤로), 오른쪽 선 아이콘 1~3개(검색 · 필터 · ···).
 * 화면 제목은 머리줄이 아니라 본문 첫 줄에 크게(LargeTitle) 쓴다.
 * 프로필 동그라미를 누르면 흰 팝오버: 계정 줄 › / 휴지통 / 설정 / 로그아웃(빨강).
 */
import { useState, type ReactNode } from 'react';
import { Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft, ChevronRight, LogIn, LogOut, Settings, Trash2 } from 'lucide-react-native';
import { getSession, signOut } from '../lib/server';
import { pendingChanges } from '../lib/store';
import { useTheme } from '../lib/theme';
import { confirm } from './dialogs';
import { SyncBadge } from './SyncBadge';

export function initialOf(email?: string | null) {
  return (email ?? '나').slice(0, 1).toUpperCase();
}

export function Avatar({ size = 33, onPress }: { size?: number; onPress?(): void }) {
  const t = useTheme();
  const s = getSession();
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole="button" accessibilityLabel="계정 메뉴" hitSlop={6}
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: t.accent, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontSize: size * 0.45, fontWeight: '700' }}>{initialOf(s?.user.email)}</Text>
    </Pressable>
  );
}

export async function logoutFlow() {
  const pending = pendingChanges();
  const ok = await confirm({
    title: '로그아웃',
    message: pending ? `아직 서버에 올리지 않은 변경이 ${pending}개 있습니다. 로그아웃하면 이 기기의 사본과 함께 사라집니다.` : '이 기기의 노트 사본을 지웁니다. 서버에는 그대로 남습니다.',
    ok: '로그아웃',
    danger: true,
  });
  if (ok) await signOut();
}

/** 탭 화면 머리줄: 프로필 · (동기화) · 오른쪽 아이콘들 */
export function TabHeader({ right, children }: { right?: ReactNode; children?: ReactNode }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [menu, setMenu] = useState(false);
  return (
    <View style={{ paddingTop: insets.top + 6, backgroundColor: t.panel }}>
      <View style={st.row}>
        <Avatar onPress={() => setMenu(true)} />
        <View style={{ flex: 1 }}>{children}</View>
        <SyncBadge />
        {right}
      </View>
      <ProfileMenu visible={menu} top={insets.top + 48} onClose={() => setMenu(false)} />
    </View>
  );
}

/** 스택 화면 머리줄: ‹ 뒤로 · 오른쪽 아이콘들 (제목은 LargeTitle로 본문에) */
export function BackHeader({ right, title, onBack }: { right?: ReactNode; title?: string; onBack?(): void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: insets.top + 6, backgroundColor: t.panel }}>
      <View style={st.row}>
        <Pressable onPress={onBack ?? (() => (router.canGoBack() ? router.back() : router.replace('/')))} accessibilityRole="button" accessibilityLabel="뒤로" hitSlop={8} style={st.back}>
          <ChevronLeft size={26} color={t.ink} />
        </Pressable>
        <Text style={[st.midTitle, { color: t.ink }]} numberOfLines={1}>{title ?? ''}</Text>
        {right}
      </View>
    </View>
  );
}

/** 모달 화면 머리줄: 취소 · 제목(가운데) · 완료 (실물: 설정·필터·태그 관리 등) */
export function ModalHeader({ title, left, right, onLeft, onRight, rightDisabled }: { title: string; left?: string; right?: string; onLeft?(): void; onRight?(): void; rightDisabled?: boolean }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: insets.top + 6, backgroundColor: t.panel }}>
      <View style={[st.row, { justifyContent: 'space-between' }]}>
        <Pressable onPress={onLeft} disabled={!onLeft} hitSlop={8} style={st.side} accessibilityRole="button">
          {left ? <Text style={{ color: t.accent, fontSize: 16 }}>{left}</Text> : null}
        </Pressable>
        <Text style={[st.modalTitle, { color: t.ink }]} numberOfLines={1}>{title}</Text>
        <Pressable onPress={onRight} disabled={!onRight || rightDisabled} hitSlop={8} style={[st.side, { alignItems: 'flex-end' }]} accessibilityRole="button">
          {right ? <Text style={{ color: rightDisabled ? t.ink3 : t.accent, fontSize: 16, fontWeight: '600' }}>{right}</Text> : null}
        </Pressable>
      </View>
    </View>
  );
}

/** 본문 첫 줄 큰 제목 (실물: 노트북 이름 굵게 ~28pt) */
export function LargeTitle({ children, count }: { children: string; count?: number }) {
  const t = useTheme();
  return (
    <Text style={[st.large, { color: t.ink }]} numberOfLines={2}>
      {children}
      {count != null ? <Text style={{ color: t.ink3, fontWeight: '400' }}>{` (${count})`}</Text> : null}
    </Text>
  );
}

/** 'N개의 노트' 같은 작은 회색 개수 줄 + 아래 구분선 */
export function CountLine({ children }: { children: string }) {
  const t = useTheme();
  return (
    <View style={[st.countWrap, { borderBottomColor: t.line }]}>
      <Text style={[st.count, { color: t.ink3 }]}>{children}</Text>
    </View>
  );
}

function ProfileMenu({ visible, top, onClose }: { visible: boolean; top: number; onClose(): void }) {
  const t = useTheme();
  const s = getSession();
  const go = (fn: () => void) => () => { onClose(); setTimeout(fn, Platform.OS === 'ios' ? 250 : 0); };
  const Item = ({ icon, label, danger, onPress }: { icon: ReactNode; label: string; danger?: boolean; onPress(): void }) => (
    <Pressable onPress={go(onPress)} accessibilityRole="menuitem" accessibilityLabel={label} style={({ pressed }) => [st.mItem, pressed && { backgroundColor: t.surface }]}>
      {icon}
      <Text style={[st.mText, { color: danger ? t.danger : t.ink }]}>{label}</Text>
    </Pressable>
  );
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="닫기" />
      <View style={[st.menu, { top, backgroundColor: t.float, borderColor: t.line }]}>
        <Pressable onPress={go(() => router.push('/settings/account'))} accessibilityRole="menuitem" accessibilityLabel="계정"
          style={({ pressed }) => [st.acct, pressed && { backgroundColor: t.surface }]}>
          <Avatar size={36} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: t.ink, fontSize: 15, fontWeight: '700' }} numberOfLines={1}>{s ? s.user.email.split('@')[0] : '이 기기'}</Text>
            <Text style={{ color: t.ink3, fontSize: 12 }} numberOfLines={1}>{s ? s.user.email : '로그인하지 않음'}</Text>
          </View>
          <ChevronRight size={18} color={t.ink3} />
        </Pressable>
        <View style={[st.sep, { backgroundColor: t.line }]} />
        <Item icon={<Trash2 size={18} color={t.ink} />} label="휴지통" onPress={() => router.push('/trash')} />
        <Item icon={<Settings size={18} color={t.ink} />} label="설정" onPress={() => router.push('/settings')} />
        {s ? (
          <Item icon={<LogOut size={18} color={t.danger} />} label="로그아웃" danger onPress={() => void logoutFlow()} />
        ) : (
          <Item icon={<LogIn size={18} color={t.ink} />} label="로그인" onPress={() => router.push('/login')} />
        )}
      </View>
    </Modal>
  );
}

const shadow = Platform.select({
  web: { boxShadow: '0 6px 24px rgba(0,0,0,0.14)' } as object,
  default: { elevation: 8, shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 14, shadowOffset: { width: 0, height: 5 } },
});

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 46, paddingHorizontal: 16, gap: 4 },
  back: { width: 36, height: 40, justifyContent: 'center', marginLeft: -6 },
  midTitle: { flex: 1, fontSize: 16, fontWeight: '600', textAlign: 'center' },
  side: { minWidth: 56 },
  modalTitle: { fontSize: 17, fontWeight: '600', flex: 1, textAlign: 'center' },
  large: { fontSize: 28, fontWeight: '700', paddingHorizontal: 17, paddingTop: 8, paddingBottom: 14 },
  countWrap: { borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: 17, paddingTop: 10, paddingBottom: 8 },
  count: { fontSize: 12 },
  menu: { position: 'absolute', left: 16, width: 250, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 6, ...shadow },
  acct: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10 },
  sep: { height: StyleSheet.hairlineWidth, marginHorizontal: 14, marginVertical: 4 },
  mItem: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, height: 44 },
  mText: { fontSize: 15 },
});
