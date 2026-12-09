/** 더보기: 바로가기, 계정·동기화, 서버, 화면 테마, 정보 */
import { useMemo } from 'react';
import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import Constants from 'expo-constants';
import { Book, CalendarSync, Cloud, FileText, Info, LayoutTemplate, Paperclip, ScanLine, Sun, Users, LogIn, LogOut, Moon, RefreshCw, Search, Server, Star, Tag as TagIcon, Trash2, ShieldCheck, Sparkles, Boxes, Lock, Bot, KeyRound } from 'lucide-react-native';
import { getServerUrl, getSession, signOut, sync, useSyncStatus } from '../../lib/server';
import { get, getSetting, getShortcuts, openDailyNote, pendingChanges, setSetting, toggleShortcut, trashedNotes, useVersion } from '../../lib/store';
import { useTheme, type ThemePref } from '../../lib/theme';
import { relDate } from '../../lib/format';
import { useAiStatus } from '../../lib/ai';
import { Header, ListRow, Section, openNote, startScan } from '../../ui/kit';
import { confirm, safe, sheet, toast } from '../../ui/dialogs';

const THEME_LABEL: Record<ThemePref, string> = { system: '기기 설정 따르기', light: '밝게', dark: '어둡게' };

export default function MoreTab() {
  const v = useVersion();
  const t = useTheme();
  const ai = useAiStatus();
  const st = useSyncStatus();
  const session = getSession();
  const server = getServerUrl();
  const shortcuts = useMemo(() => getShortcuts(), [v]);
  const theme = getSetting<ThemePref>('theme') ?? 'system';

  const syncText =
    st.phase === 'syncing' ? '동기화 중…'
    : st.phase === 'error' ? `실패: ${st.error ?? ''}`
    : st.pending ? `변경 ${st.pending}개 대기`
    : st.lastSync ? `동기화됨 · ${relDate(st.lastSync)}`
    : '대기';

  const logout = async () => {
    const pending = pendingChanges();
    const ok = await confirm({
      title: '로그아웃',
      message: pending ? `아직 서버에 올리지 않은 변경이 ${pending}개 있습니다. 로그아웃하면 이 기기의 사본과 함께 사라집니다.` : '이 기기의 노트 사본을 지웁니다. 서버에는 그대로 남습니다.',
      ok: '로그아웃',
      danger: true,
    });
    if (ok) await signOut();
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.app }}>
      <Header title="더보기" />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <ListRow icon={<Sun size={18} color={t.accent} />} label="오늘 노트" onPress={() => { const r = safe(() => openDailyNote()); if (r) { if (r.created) toast('오늘 노트를 만들었습니다.'); openNote(r.note.guid); } }} />
        <ListRow icon={<LayoutTemplate size={18} color={t.ink2} />} label="템플릿으로 새 노트" onPress={() => router.push('/templates')} />
        <ListRow icon={<Paperclip size={18} color={t.ink2} />} label="첨부 모아 보기" detail="사진·PDF·파일" onPress={() => router.push('/files')} />
        {ai?.enabled ? <ListRow icon={<Bot size={18} color={t.primary} />} label="AI 비서" detail="내 노트를 보고 답하는 대화" onPress={() => router.push('/assistant')} /> : null}
        {ai?.enabled ? <ListRow icon={<Sparkles size={18} color={t.primary} />} label="AI 정리 비서" detail="노트북·태그·제목 제안" onPress={() => router.push('/organize')} /> : null}
        <ListRow icon={<ScanLine size={18} color={t.ink2} />} label="문서 스캔" detail="여러 장 → 노트 한 개" onPress={() => void startScan()} />
        {session ? <ListRow icon={<Boxes size={18} color={t.ink2} />} label="스페이스" detail="같이 쓰는 공간" onPress={() => router.push('/spaces')} /> : null}
        {session ? <ListRow icon={<Users size={18} color={t.ink2} />} label="나와 공유됨" onPress={() => router.push('/shared')} /> : null}
        {session ? <ListRow icon={<CalendarSync size={18} color={t.ink2} />} label="다른 캘린더와 연결" detail="구글·아웃룩·애플" onPress={() => router.push('/calendar-feed')} /> : null}
        <ListRow icon={<Lock size={18} color={t.ink2} />} label="앱 잠금" detail={getSetting('appLock') ? '켜짐' : '꺼짐'} onPress={() => router.push('/lock')} />
        {shortcuts.length ? <Section title="바로가기" /> : null}
        {shortcuts.map((sc) => {
          const remove = () => toggleShortcut(sc);
          if (sc.kind === 'note') {
            const n = get('note', sc.id);
            return n ? <ListRow key={sc.id} icon={<FileText size={18} color={t.primary} />} label={n.title || '제목 없음'} onPress={() => openNote(n.guid)} onLongPress={remove} /> : null;
          }
          if (sc.kind === 'notebook') {
            const nb = get('notebook', sc.id);
            return nb ? <ListRow key={sc.id} icon={<Book size={18} color={t.primary} />} label={nb.name} onPress={() => router.push({ pathname: '/notebook/[guid]', params: { guid: nb.guid } })} onLongPress={remove} /> : null;
          }
          if (sc.kind === 'tag') {
            const tag = get('tag', sc.id);
            return tag ? <ListRow key={sc.id} icon={<TagIcon size={18} color={t.primary} />} label={tag.name} onPress={() => router.push({ pathname: '/tag/[guid]', params: { guid: tag.guid } })} onLongPress={remove} /> : null;
          }
          if (sc.kind === 'search') {
            const s = get('search', sc.id);
            return s ? <ListRow key={sc.id} icon={<Search size={18} color={t.primary} />} label={s.name} onPress={() => router.push({ pathname: '/search', params: { q: s.query } })} onLongPress={remove} /> : null;
          }
          return null;
        })}

        <Section title="계정" />
        {session ? (
          <>
            <ListRow icon={<Cloud size={18} color={t.accent} />} label={session.user.email} detail={session.user.emailConfirmed ? undefined : '이메일 확인 전'} />
            <ListRow icon={<RefreshCw size={18} color={t.ink2} />} label="지금 동기화" detail={syncText} onPress={() => void sync.syncNow()} />
            <ListRow icon={<ShieldCheck size={18} color={t.ink2} />} label="2단계 인증" detail="인증 앱 코드" onPress={() => router.push('/twofa')} />
            <ListRow icon={<KeyRound size={18} color={ai?.enabled ? t.accent : t.ink2} />} label="내 AI 키" detail={ai?.source === 'user' ? '내 키로 사용 중' : ai?.paused ? 'AI 멈춤' : ai?.enabled ? '서버 AI 사용 중' : '키를 넣으면 AI가 켜짐'} onPress={() => router.push('/ai-key')} />
            <ListRow icon={<LogOut size={18} color={t.danger} />} label="로그아웃" danger onPress={logout} />
          </>
        ) : server ? (
          <ListRow icon={<LogIn size={18} color={t.accent} />} label="로그인" detail="이 기기에만 저장 중" onPress={() => router.push('/login')} />
        ) : (
          <ListRow icon={<Cloud size={18} color={t.ink3} />} label="로그인하지 않음" detail="이 기기에만 저장 중" />
        )}

        <Section title="서버" />
        <ListRow icon={<Server size={18} color={t.ink2} />} label={server ? '서버 주소' : '서버 연결'} detail={server || '없음'} onPress={() => router.push('/welcome')} />

        <Section title="화면" />
        <ListRow
          icon={<Moon size={18} color={t.ink2} />}
          label="테마"
          detail={THEME_LABEL[theme]}
          onPress={() => sheet((Object.keys(THEME_LABEL) as ThemePref[]).map((k) => ({ label: THEME_LABEL[k], selected: k === theme, onPress: () => setSetting('theme', k === 'system' ? null : k) })), '테마')}
        />

        <Section title="정리" />
        <ListRow icon={<Star size={18} color={t.ink2} />} label="바로가기 추가" detail="노트·노트북·태그 메뉴에서" />
        <ListRow icon={<Trash2 size={18} color={t.ink2} />} label="휴지통" detail={String(trashedNotes().length)} onPress={() => router.push('/trash')} />

        <Section title="정보" />
        <ListRow icon={<Info size={18} color={t.ink2} />} label="note 모바일" detail={`버전 ${Constants.expoConfig?.version ?? ''}`} />
      </ScrollView>
    </View>
  );
}
