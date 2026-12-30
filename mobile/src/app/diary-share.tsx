/**
 * 일기 공유·내보내기 (웹 DiaryShareDialog의 휴대폰판): 기간을 고르고(일기마다 빼기 가능) → 링크(비밀번호·위치 숨기기·기한) / Word / PDF.
 * 만든 링크 목록도 여기서 다시 보내고 끈다.
 */
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Pressable, Share, StyleSheet, Switch, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CheckCircle2, ChevronDown, Circle, FileText, Link2, Printer, Send, Trash2 } from 'lucide-react-native';
import { dayKey, diaryMatches, formatDiaryDate, type DiaryNote } from '@core/diary';
import { byDate, entryTitle, inDays, rangeLabel } from '@core/diaryExport';
import { diaryLinkUrl, LINK_EXPIRY, linkNote, type DiaryLinkInfo } from '@core/diaryLinks';
import { exportDiary } from '../lib/diaryExport';
import { diaryLinkApi, listDiaries } from '../lib/diary';
import { authMessage, getServerUrl, sync } from '../lib/server';
import { online } from '../lib/share';
import { get, useVersion } from '../lib/store';
import { KAV_BEHAVIOR } from '../lib/keyboard';
import { useTheme } from '../lib/theme';
import { Header, Section } from '../ui/kit';
import { Button, Field } from '../ui/form';
import { confirm, prompt, sheet, toast } from '../ui/dialogs';

const linkUrl = (token: string) => diaryLinkUrl(getServerUrl(), token);
const isDay = (s: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); return !!m && dayKey(new Date(+m[1], +m[2] - 1, +m[3]).getTime()) === s; };

export default function DiaryShareScreen() {
  const { q = '' } = useLocalSearchParams<{ q?: string }>();
  const v = useVersion();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const all = useMemo(() => byDate(listDiaries()), [v]);
  // 찾기로 거른 채 열었으면 그 일기만 골라 둔다 (나머지는 빼 둠)
  const [init] = useState(() => { const m = q.trim() ? all.filter((n) => diaryMatches(n, q, (g) => get('tag', g)?.name)) : all; return m.length ? m : all; });
  const now = dayKey(Date.now());
  const [from, setFrom] = useState(() => (init.length ? dayKey(init[0].diary.occurredAt) : now));
  const [to, setTo] = useState(() => (init.length ? dayKey(init[init.length - 1].diary.occurredAt) : now));
  const [off, setOff] = useState<Set<string>>(() => new Set(init.length < all.length ? all.filter((n) => !init.includes(n)).map((n) => n.guid) : []));
  const inRange = useMemo(() => inDays(all, from, to), [all, from, to]);
  const picked = inRange.filter((n) => !off.has(n.guid));
  const [title, setTitle] = useState('');
  const shownTitle = title.trim() || rangeLabel(picked) || '일기';
  const [password, setPassword] = useState('');
  const [hideLoc, setHideLoc] = useState(false);
  const [expires, setExpires] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [links, setLinks] = useState<DiaryLinkInfo[]>([]);
  const canLink = online();
  const loadLinks = () => { if (canLink) diaryLinkApi.list().then(setLinks, () => undefined); };
  useEffect(loadLinks, [canLink]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (what: string, fn: () => Promise<void>) => {
    if (busy) return;
    if (!picked.length) return toast('고른 일기가 없습니다.');
    setBusy(what);
    try { await fn(); } catch (e) { toast(authMessage(e)); } finally { setBusy(null); }
  };
  const makeFile = (kind: 'docx' | 'pdf') => run('파일 만드는 중…', async () => {
    const missing = await exportDiary(kind, shownTitle, picked, setBusy);
    if (missing) toast(`읽지 못한 사진 ${missing}장은 빠졌습니다`);
  });
  const send = (token: string, name: string) => Share.share({ message: linkUrl(token), title: name }).then(() => undefined, () => toast(linkUrl(token)));
  const makeLink = () => run('링크 만드는 중…', async () => {
    await sync.syncNow(); // 방금 쓴 일기도 서버에 있어야 링크에 담긴다
    if (sync.status.phase === 'error') throw new Error(`서버에 닿지 않습니다: ${sync.status.error ?? ''}`);
    const r = await diaryLinkApi.create({ title: shownTitle, guids: picked.map((n) => n.guid), password: password || undefined, hideLocation: hideLoc, expiresDays: expires });
    setPassword('');
    loadLinks();
    toast(`일기 ${r.count}개 링크를 만들었습니다`);
    await send(r.token, shownTitle);
  });
  const removeLink = async (l: DiaryLinkInfo) => {
    if (!(await confirm({ title: '링크 끄기', message: `'${l.title}' 링크로는 더 이상 열 수 없게 됩니다.`, ok: '끄기', danger: true }))) return;
    await diaryLinkApi.remove(l.token).catch((e) => toast(authMessage(e)));
    loadLinks();
  };

  const setRange = (a: string, b: string) => { setFrom(a <= b ? a : b); setTo(a <= b ? b : a); };
  const typeDay = async (which: 'from' | 'to') => {
    const x = await prompt({ title: which === 'from' ? '시작 날짜' : '끝 날짜', message: '예: 2026-12-21', value: which === 'from' ? from : to, ok: '확인' });
    if (x == null) return;
    if (!isDay(x.trim())) return toast('날짜를 2026-12-21 처럼 적어 주세요.');
    setRange(which === 'from' ? x.trim() : from, which === 'to' ? x.trim() : to);
  };
  const presets = () => {
    const years = [...new Set(all.map((n) => new Date(n.diary.occurredAt).getFullYear()))].sort((a, b) => b - a);
    const month = now.slice(0, 8);
    void sheet([
      ...(all.length ? [{ label: '모든 일기', onPress: () => setRange(dayKey(all[0].diary.occurredAt), dayKey(all[all.length - 1].diary.occurredAt)) }] : []),
      { label: '이번 달', onPress: () => setRange(`${month}01`, now) },
      ...years.map((y) => ({ label: `${y}년`, onPress: () => setRange(`${y}-01-01`, `${y}-12-31`) })),
    ], '기간');
  };
  const toggle = (g: string) => setOff((s) => { const x = new Set(s); if (!x.delete(g)) x.add(g); return x; });
  const allOn = inRange.length > 0 && picked.length === inRange.length;

  const pill = (label: string, name: string, onPress: () => void) => (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={name} style={[st.pill, { borderColor: t.line, backgroundColor: t.panel }]}>
      <Text style={{ color: t.ink, fontSize: 14 }}>{label}</Text><ChevronDown size={13} color={t.ink3} />
    </Pressable>
  );
  const action = (label: string, icon: React.ReactNode, onPress: () => void) => (
    <Pressable onPress={onPress} disabled={!!busy} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [st.action, { borderColor: t.line, backgroundColor: pressed ? t.surface : t.panel, opacity: busy ? 0.5 : 1 }]}>
      {icon}<Text style={{ color: t.ink, fontSize: 14.5, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.app }} behavior={KAV_BEHAVIOR}>
      <Header back title="일기 공유·내보내기" sub={`${picked.length}/${inRange.length}개 고름`} />
      <FlatList
        data={inRange} keyExtractor={(n) => n.guid} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}
        extraData={off}
        ListHeaderComponent={
          <>
            <View style={{ paddingHorizontal: 16 }}>
              <View style={st.range}>
                {pill(from, `시작 날짜 ${from}`, () => void typeDay('from'))}
                <Text style={{ color: t.ink2 }}>~</Text>
                {pill(to, `끝 날짜 ${to}`, () => void typeDay('to'))}
                {pill('기간', '기간 고르기', presets)}
              </View>
              <Field label="제목" value={title} onChangeText={setTitle} placeholder={rangeLabel(picked) || '일기'} maxLength={120} accessibilityLabel="제목" />
            </View>

            <Section title="파일로 내보내기" />
            <View style={st.actions}>
              {action('Word', <FileText size={17} color={t.ink2} />, () => void makeFile('docx'))}
              {action('PDF', <Printer size={17} color={t.ink2} />, () => void makeFile('pdf'))}
            </View>
            {busy ? <View style={st.busy} accessibilityLiveRegion="polite"><ActivityIndicator color={t.accent} /><Text style={{ color: t.ink2, fontSize: 13 }}>{busy}</Text></View> : null}

            <Section title="링크로 공유" />
            {canLink ? (
              <View style={{ paddingHorizontal: 16 }}>
                <Text style={[st.help, { color: t.ink2 }]}>받은 사람은 로그인 없이 고른 일기만 읽을 수 있습니다. 나중에 일기를 고치면 링크에도 보이고, 휴지통에 넣으면 빠집니다.</Text>
                <Field label="비밀번호 (선택)" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="new-password" maxLength={200} accessibilityLabel="링크 비밀번호" />
                <View style={st.opt}>
                  <Text style={{ flex: 1, color: t.ink, fontSize: 15 }}>기한</Text>
                  {pill(LINK_EXPIRY.find((x) => x.days === expires)!.label, '링크 기한', () => void sheet(LINK_EXPIRY.map((x) => ({ label: x.label, selected: x.days === expires, onPress: () => setExpires(x.days) })), '링크 기한'))}
                </View>
                <View style={st.opt}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: t.ink, fontSize: 15 }}>지도 위치 숨기기</Text>
                    <Text style={{ color: t.ink3, fontSize: 12.5 }}>좌표를 빼고 장소 이름만 보냅니다</Text>
                  </View>
                  <Switch value={hideLoc} onValueChange={setHideLoc} trackColor={{ true: t.accent, false: t.line }} accessibilityLabel="지도 위치 숨기기" />
                </View>
                <Button title="링크 만들어 보내기" onPress={() => void makeLink()} disabled={!!busy} />
              </View>
            ) : <Text style={[st.help, { color: t.ink2, paddingHorizontal: 16 }]}>서버에 로그인해야 링크를 만들 수 있습니다. Word·PDF는 로그인 없이도 됩니다.</Text>}
            {links.length ? (
              <>
                <Section title="만든 링크" />
                {links.map((l) => (
                  <View key={l.token} style={[st.link, { backgroundColor: t.panel, borderBottomColor: t.line }]}>
                    <Link2 size={17} color={t.ink3} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={{ color: t.ink, fontSize: 14.5 }} numberOfLines={1}>{l.title}</Text>
                      <Text style={{ color: t.ink3, fontSize: 12.5 }}>{linkNote(l)}</Text>
                    </View>
                    <Pressable onPress={() => void send(l.token, l.title)} hitSlop={6} style={st.icon} accessibilityRole="button" accessibilityLabel={`${l.title} 링크 보내기`}><Send size={18} color={t.accent} /></Pressable>
                    <Pressable onPress={() => void removeLink(l)} hitSlop={6} style={st.icon} accessibilityRole="button" accessibilityLabel={`${l.title} 링크 끄기`}><Trash2 size={18} color={t.danger} /></Pressable>
                  </View>
                ))}
              </>
            ) : null}

            <Section title="넣을 일기" />
            {inRange.length ? (
              <Pressable onPress={() => setOff(allOn ? new Set(inRange.map((n) => n.guid)) : new Set())} accessibilityRole="button" style={st.all}>
                <Text style={{ color: t.accent, fontSize: 14, fontWeight: '600' }}>{allOn ? '모두 빼기' : '모두 고르기'}</Text>
              </Pressable>
            ) : <Text style={[st.help, { color: t.ink3, paddingHorizontal: 16 }]}>이 기간에 일기가 없습니다.</Text>}
          </>
        }
        renderItem={({ item }) => <Entry n={item} on={!off.has(item.guid)} onPress={() => toggle(item.guid)} />}
      />
    </KeyboardAvoidingView>
  );
}

function Entry({ n, on, onPress }: { n: DiaryNote; on: boolean; onPress(): void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`${formatDiaryDate(n.diary.occurredAt, false)} ${entryTitle(n)}`}
      style={[st.link, { backgroundColor: t.panel, borderBottomColor: t.line }]}>
      {on ? <CheckCircle2 size={21} color="#fff" fill={t.accent} /> : <Circle size={21} color={t.ink3} />}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: t.ink, fontSize: 15 }} numberOfLines={1}>{entryTitle(n)}</Text>
        <Text style={{ color: t.ink3, fontSize: 12.5 }}>{formatDiaryDate(n.diary.occurredAt, false)}</Text>
      </View>
    </Pressable>
  );
}

const st = StyleSheet.create({
  range: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 14 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 38, borderWidth: 1, borderRadius: 10, paddingHorizontal: 11 },
  actions: { flexDirection: 'row', gap: 10, paddingHorizontal: 16 },
  action: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, height: 46, borderWidth: 1, borderRadius: 12 },
  busy: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 12 },
  help: { fontSize: 13, lineHeight: 19 },
  opt: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 14 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  icon: { padding: 4 },
  all: { paddingHorizontal: 16, paddingBottom: 10 },
});
