/**
 * 설정 (실물 Evernote 휴대폰 '프로필 → 설정', 드라이브 기록 21~22·57): 전체 화면 목록.
 * 머리 = 가운데 '설정' + 오른쪽 '완료', 바로 아래 설정 검색, 줄 = 선 아이콘 + 이름 + ›, 맨 아래 가운데 앱 버전.
 * 예전 '더보기' 탭에 있던 항목(계정·동기화·서버·테마·앱 잠금…)은 모두 여기 하위 화면으로 옮겼다.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import Constants from 'expo-constants';
import { Book, CalendarDays, CheckCircle2, FileText, LayoutTemplate, Lock, Menu, Moon, Puzzle, RefreshCw, Search, Sparkles, UserRound } from 'lucide-react-native';
import { useTheme } from '../../lib/theme';
import { ModalHeader } from '../../ui/TopBar';
import { SettingRow } from '../../ui/settingsKit';

interface Item { key: string; label: string; words?: string; icon(c: string): ReactNode; go(): void }

const page = (p: string) => () => router.push({ pathname: '/settings/[page]', params: { page: p } });

const ITEMS: Item[] = [
  { key: 'theme', label: '다크 모드', words: '테마 밝게 어둡게', icon: (c) => <Moon size={20} color={c} />, go: page('theme') },
  { key: 'nav', label: '내비게이션', words: '탭 시작 페이지 섹션', icon: (c) => <Menu size={20} color={c} />, go: () => router.push('/settings/navigation') },
  { key: 'notes', label: '노트', words: '보기 목록 정렬 태그', icon: (c) => <FileText size={20} color={c} />, go: page('notes') },
  { key: 'templates', label: '템플릿', words: '일일 노트 오늘 노트', icon: (c) => <LayoutTemplate size={20} color={c} />, go: page('templates') },
  { key: 'notebooks', label: '노트북', words: '기본 노트북', icon: (c) => <Book size={20} color={c} />, go: page('notebooks') },
  { key: 'tasks', label: '작업', words: '완료된 작업', icon: (c) => <CheckCircle2 size={20} color={c} />, go: page('tasks') },
  { key: 'ai', label: 'AI 기능', words: 'AI 키 비서 정리', icon: (c) => <Sparkles size={20} color={c} />, go: page('ai') },
  { key: 'lock', label: '암호', words: '앱 잠금 지문 얼굴', icon: (c) => <Lock size={20} color={c} />, go: () => router.push('/lock') },
  { key: 'calendar', label: '캘린더', words: '캘린더 계정 연결 구글', icon: (c) => <CalendarDays size={20} color={c} />, go: page('calendar') },
  { key: 'sync', label: '동기화', words: '지금 동기화 서버 주소', icon: (c) => <RefreshCw size={20} color={c} />, go: page('sync') },
  { key: 'account', label: '계정', words: '로그인 로그아웃 이메일 2단계 인증', icon: (c) => <UserRound size={20} color={c} />, go: page('account') },
  { key: 'more', label: '추가 기능', words: '첨부 파일 나와 공유됨 스페이스', icon: (c) => <Puzzle size={20} color={c} />, go: page('more') },
];

export default function SettingsScreen() {
  const t = useTheme();
  const [q, setQ] = useState('');
  const items = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? ITEMS.filter((x) => `${x.label} ${x.words ?? ''}`.toLowerCase().includes(s)) : ITEMS;
  }, [q]);
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <ModalHeader title="설정" right="완료" onRight={close} />
      <View style={[st.search, { borderColor: t.accent, backgroundColor: t.editor }]}>
        <TextInput value={q} onChangeText={setQ} placeholder="설정 검색" placeholderTextColor={t.ink3} accessibilityLabel="설정 검색"
          style={{ flex: 1, color: t.ink, fontSize: 16, paddingVertical: 0 }} returnKeyType="search" />
        <Search size={18} color={t.ink2} />
      </View>
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        {items.map((x) => <SettingRow key={x.key} icon={x.icon(t.ink)} label={x.label} onPress={x.go} />)}
        {!items.length ? <Text style={{ color: t.ink3, textAlign: 'center', marginTop: 30 }}>찾는 설정이 없어요.</Text> : null}
        <Text style={[st.version, { color: t.ink3 }]}>note {Constants.expoConfig?.version ?? ''}</Text>
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginTop: 6, marginBottom: 10, height: 42, borderRadius: 8, borderWidth: 2, paddingHorizontal: 12 },
  version: { textAlign: 'center', fontSize: 13, marginTop: 28 },
});
