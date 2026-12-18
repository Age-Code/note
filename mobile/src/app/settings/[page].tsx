/**
 * 설정 하위 화면 (실물 Evernote 휴대폰, 드라이브 기록 23·28~59): ‹ + 가운데 제목, 아래 줄 목록.
 * theme 다크 모드 · notes 노트 · templates 템플릿(일일 노트) · notebooks 노트북 · tasks 작업 설정 ·
 * ai AI 기능 · calendar 캘린더 · sync 동기화 · account 계정 · more 추가 기능.
 * 웹과 같이 쓰는 설정은 공용 pref('settings'·'daily'), 이 기기 것은 store setting에 둔다.
 */
import { useMemo, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Bot, Boxes, CalendarSync, Cloud, KeyRound, LogIn, LogOut, Paperclip, Plus, RefreshCw, Server, ShieldCheck, Sparkles, Sun, Users } from 'lucide-react-native';
import { BUILTIN_TEMPLATES, DEFAULT_DAILY, PREF_GUIDS, builtinById, dailySettings, type DailySettings } from '@core/templates';
import { AI_LABELS, appSettings, type AppSettings } from '@core/settings';
import { all, get, getPref, getSetting, openDailyNote, setDefaultNotebook, setPref, setSetting, useVersion } from '../../lib/store';
import { getServerUrl, getSession, sync, useSyncStatus } from '../../lib/server';
import { useTheme, type ThemePref } from '../../lib/theme';
import { relDate } from '../../lib/format';
import { useAiStatus } from '../../lib/ai';
import { getListShow, getListView, LIST_VIEW_LABEL, openNote, type ListShow, type ListView } from '../../ui/kit';
import { getSort, setSort, SORT_LABEL, type SortKey } from '../../lib/sort';
import { safe, sheet, toast } from '../../ui/dialogs';
import { BackHeader, LargeTitle, logoutFlow } from '../../ui/TopBar';
import { SettingGroup, SettingNote, SettingRow } from '../../ui/settingsKit';

const TITLES: Record<string, string> = {
  theme: '다크 모드', notes: '노트', templates: '템플릿', notebooks: '노트북', tasks: '작업 설정',
  ai: 'AI 기능', calendar: '캘린더', sync: '동기화', account: '계정', more: '추가 기능',
};

export default function SettingsPage() {
  const { page } = useLocalSearchParams<{ page: string }>();
  useVersion();
  const t = useTheme();
  const title = TITLES[page] ?? '설정';
  const Body = BODIES[page];
  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <BackHeader title={title} />
      <ScrollView contentContainerStyle={{ paddingBottom: 60 }}>
        {Body ? <Body /> : <LargeTitle>설정</LargeTitle>}
      </ScrollView>
    </View>
  );
}

const BODIES: Record<string, () => ReactNode> = { theme: ThemePage, notes: NotesPage, templates: TemplatesPage, notebooks: NotebooksPage, tasks: TasksPage, ai: AiPage, calendar: CalendarPage, sync: SyncPage, account: AccountPage, more: MorePage };

function ThemePage() {
  const cur = getSetting<ThemePref>('theme') ?? 'system';
  const set = (k: ThemePref) => setSetting('theme', k === 'system' ? null : k);
  return (
    <>
      <SettingRow label="장치 설정 사용" detail="시스템을 따라 라이트 테마와 다크 테마 사이를 자동으로 전환합니다." checked={cur === 'system'} onPress={() => set('system')} />
      <SettingRow label="라이트 모드" checked={cur === 'light'} onPress={() => set('light')} />
      <SettingRow label="다크 모드" checked={cur === 'dark'} onPress={() => set('dark')} />
    </>
  );
}

function NotesPage() {
  const view = getListView();
  const show = getListShow();
  const sort = getSort();
  const setShow = (p: Partial<ListShow>) => setSetting('listShow', { ...show, ...p });
  return (
    <>
      <SettingRow label="목록 보기" detail="노트 목록을 제목만·작게·크게·카드로 보여요." value={LIST_VIEW_LABEL[view]}
        onPress={() => void sheet((Object.keys(LIST_VIEW_LABEL) as ListView[]).map((k) => ({ label: LIST_VIEW_LABEL[k], selected: k === view, onPress: () => setSetting('listView', k) })), '목록 보기')} />
      <SettingRow label="정렬 기준" detail="같은 기준을 다시 고르면 방향이 바뀌어요." value={SORT_LABEL[sort]}
        onPress={() => void sheet((Object.keys(SORT_LABEL) as SortKey[]).map((k) => ({ label: SORT_LABEL[k], selected: k === sort, onPress: () => setSort(k) })), '정렬 기준')} />
      <SettingRow label="이미지 표시" detail="목록에 노트 속 첫 사진을 작게 보여요." toggle={show.images} onToggle={(on) => setShow({ images: on })} />
      <SettingRow label="본문 텍스트 표시" detail="목록에 본문 첫 줄을 보여요." toggle={show.body} onToggle={(on) => setShow({ body: on })} />
      <SettingRow label="태그 표시" detail="목록에 노트의 태그를 보여요." toggle={show.tags} onToggle={(on) => setShow({ tags: on })} />
      <SettingRow label="노트 위에 태그 표시" detail="노트의 태그를 제목 위에 한 줄로 표시해요." toggle={getSetting<boolean>('noteTagsTop') ?? true} onToggle={(on) => setSetting('noteTagsTop', on ? null : false)} />
    </>
  );
}

function TemplatesPage() {
  const t = useTheme();
  const cfg = dailySettings(get('pref', PREF_GUIDS.daily));
  const save = (p: Partial<DailySettings>) => safe(() => setPref('daily', { ...DEFAULT_DAILY, ...cfg, ...p }));
  const nb = cfg.notebookGuid ? get('notebook', cfg.notebookGuid) : undefined;
  const tplName = cfg.templateId === 'blank' ? '빈 노트' : builtinById(cfg.templateId)?.name ?? get('template', cfg.templateId)?.name ?? '기본';
  const pickNb = () => void sheet([
    { label: '기본 노트북', selected: !nb, onPress: () => save({ notebookGuid: null }) },
    ...all('notebook').sort((a, b) => a.name.localeCompare(b.name, 'ko')).map((x) => ({ label: x.name, selected: x.guid === cfg.notebookGuid, onPress: () => save({ notebookGuid: x.guid }) })),
  ], '일일 노트를 넣을 노트북');
  const pickTpl = () => void sheet([
    { label: '빈 노트', selected: cfg.templateId === 'blank', onPress: () => save({ templateId: 'blank' }) },
    ...all('template').map((x) => ({ label: x.name, selected: x.guid === cfg.templateId, onPress: () => save({ templateId: x.guid }) })),
    ...BUILTIN_TEMPLATES.map((b) => ({ label: b.name, detail: b.category, selected: b.id === cfg.templateId, onPress: () => save({ templateId: b.id }) })),
  ], '일일 노트 템플릿');
  const open = () => {
    const r = safe(() => openDailyNote());
    if (!r) return;
    if (r.created) toast('오늘 노트를 만들었습니다.');
    openNote(r.note.guid);
  };
  return (
    <>
      <SettingGroup title="일일 노트" />
      <SettingRow label="노트북" value={nb?.name ?? '기본 노트북'} onPress={pickNb} />
      <SettingRow label="템플릿" value={tplName} onPress={pickTpl} />
      <SettingRow icon={<Sun size={20} color={t.accent} />} label="오늘 노트 열기" accent onPress={open} />
      <SettingGroup title="템플릿" />
      <SettingRow label="템플릿으로 새 노트" detail="노트의 ··· 메뉴에서 '템플릿으로 저장'하면 여기에 보여요." onPress={() => router.push('/templates')} />
    </>
  );
}

function NotebooksPage() {
  const nbs = all('notebook').sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const def = nbs.find((x) => x.isDefault);
  return (
    <SettingRow label="기본 노트북" detail="새 노트가 들어갈 노트북이에요." value={def?.name ?? ''}
      onPress={() => void sheet(nbs.map((x) => ({ label: x.name, selected: x.guid === def?.guid, onPress: () => void safe(() => setDefaultNotebook(x.guid)) })), '기본 노트북')} />
  );
}

function TasksPage() {
  return (
    <>
      <SettingRow label="완료된 작업 표시" toggle={getSetting<boolean>('taskShowDone') ?? true} onToggle={(on) => setSetting('taskShowDone', on ? null : false)} />
      <SettingRow label="완료된 작업을 아래로 이동" toggle={getSetting<boolean>('taskDoneLast') ?? true} onToggle={(on) => setSetting('taskDoneLast', on ? null : false)} />
    </>
  );
}

function AiPage() {
  const t = useTheme();
  const ai = useAiStatus();
  const session = getSession();
  const s = appSettings(getPref('settings'));
  const setAi = (k: keyof AppSettings['ai'], on: boolean) => safe(() => setPref('settings', { ...s, ai: { ...s.ai, [k]: on } }));
  const keyText = ai?.source === 'user' ? '내 키로 사용 중' : ai?.paused ? 'AI 멈춤' : ai?.enabled ? '서버 AI 사용 중' : '키를 넣으면 AI가 켜짐';
  if (!session) return <SettingNote>AI 기능은 서버에 로그인하면 쓸 수 있어요.</SettingNote>;
  return (
    <>
      <SettingRow icon={<KeyRound size={20} color={t.ink} />} label="내 AI 키" value={keyText} onPress={() => router.push('/ai-key')} />
      <SettingGroup title="개별 AI 기능" />
      {(Object.keys(AI_LABELS) as (keyof AppSettings['ai'])[]).map((k) => (
        <SettingRow key={k} label={AI_LABELS[k][0]} detail={AI_LABELS[k][1].replace(/ \(사이드바.*\)$/, '')} toggle={s.ai[k]} onToggle={(on) => setAi(k, on)} />
      ))}
      {ai?.enabled ? (
        <>
          <SettingGroup title="바로 쓰기" />
          <SettingRow icon={<Bot size={20} color={t.ink} />} label="AI 비서" detail="내 노트를 보고 답하는 대화" onPress={() => router.push('/assistant')} />
          <SettingRow icon={<Sparkles size={20} color={t.ink} />} label="AI 정리 비서" detail="노트북·태그·제목 제안" onPress={() => router.push('/organize')} />
        </>
      ) : null}
    </>
  );
}

function CalendarPage() {
  const t = useTheme();
  const session = getSession();
  const view = getSetting<'agenda' | 'month'>('calView') ?? 'agenda';
  return (
    <>
      <SettingRow label="기본 보기" value={view === 'month' ? '월' : '일정'}
        onPress={() => void sheet([{ label: '일정', selected: view === 'agenda', onPress: () => setSetting('calView', null) }, { label: '월', selected: view === 'month', onPress: () => setSetting('calView', 'month') }], '기본 보기')} />
      <SettingGroup title="연결된 캘린더 계정" />
      {session ? (
        <SettingRow icon={<CalendarSync size={20} color={t.ink} />} label="다른 캘린더와 연결" detail="구글·아웃룩·애플 캘린더" onPress={() => router.push('/calendar-feed')} />
      ) : (
        <SettingNote>다른 캘린더 연결은 서버에 로그인하면 쓸 수 있어요.</SettingNote>
      )}
      {session ? <SettingRow icon={<Plus size={20} color={t.accent} />} label="계정 추가" accent onPress={() => router.push('/calendar-feed')} /> : null}
    </>
  );
}

function SyncPage() {
  const t = useTheme();
  const st = useSyncStatus();
  const session = getSession();
  const server = getServerUrl();
  const text = st.phase === 'syncing' ? '동기화 중…'
    : st.phase === 'error' ? `실패: ${st.error ?? ''}`
    : st.pending ? `변경 ${st.pending}개 대기`
    : st.lastSync ? `마지막 동기화 ${relDate(st.lastSync)}`
    : '이 기기에만 저장 중';
  return (
    <>
      {session ? <SettingRow icon={<RefreshCw size={20} color={t.accent} />} label="지금 동기화" detail={text} accent onPress={() => void sync.syncNow()} /> : <SettingNote>{text}</SettingNote>}
      <SettingGroup title="서버" />
      <SettingRow icon={<Server size={20} color={t.ink} />} label={server ? '서버 주소' : '서버 연결'} value={server || '없음'} onPress={() => router.push('/welcome')} />
    </>
  );
}

function AccountPage() {
  const t = useTheme();
  const session = getSession();
  const server = getServerUrl();
  if (!session) {
    return server
      ? <SettingRow icon={<LogIn size={20} color={t.accent} />} label="로그인" detail="지금은 이 기기에만 저장 중이에요." accent onPress={() => router.push('/login')} />
      : <SettingRow icon={<Cloud size={20} color={t.ink3} />} label="로그인하지 않음" detail="서버를 연결하면 여러 기기에서 같이 써요." onPress={() => router.push('/welcome')} />;
  }
  return (
    <>
      <SettingRow icon={<Cloud size={20} color={t.ink} />} label={session.user.email} detail={session.user.emailConfirmed ? '로그인됨' : '이메일 확인 전'} />
      <SettingRow icon={<ShieldCheck size={20} color={t.ink} />} label="2단계 인증" detail="인증 앱 코드" onPress={() => router.push('/twofa')} />
      <SettingRow icon={<KeyRound size={20} color={t.ink} />} label="내 AI 키" onPress={() => router.push('/ai-key')} />
      <SettingRow icon={<LogOut size={20} color={t.danger} />} label="로그아웃" danger onPress={() => void logoutFlow()} />
    </>
  );
}

function MorePage() {
  const t = useTheme();
  const session = getSession();
  const rows = useMemo(() => [
    { icon: <Paperclip size={20} color={t.ink} />, label: '첨부 모아 보기', detail: '사진·PDF·파일', go: () => router.push('/files') },
    ...(session ? [
      { icon: <Users size={20} color={t.ink} />, label: '나와 공유됨', detail: '다른 사람이 공유한 노트·노트북', go: () => router.push('/shared') },
      { icon: <Boxes size={20} color={t.ink} />, label: '스페이스', detail: '같이 쓰는 공간', go: () => router.push('/spaces') },
    ] : []),
  ], [t, session]);
  return <>{rows.map((r) => <SettingRow key={r.label} icon={r.icon} label={r.label} detail={r.detail} onPress={r.go} />)}</>;
}
