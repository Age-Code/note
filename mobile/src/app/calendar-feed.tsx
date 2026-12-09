/**
 * 다른 캘린더와 연결 (휴대폰) — 구글·아웃룩 계정 양방향 연결(CalendarSyncSection)과 서버의 캘린더 구독 주소(.ics).
 * 휴대폰 캘린더 앱(구글·애플·아웃룩)에 이 주소를 추가하면 이 앱의 일정·작업 마감·노트 리마인더가 보인다(읽기 전용).
 * .ics 파일 가져오기는 웹·데스크톱에서 한다.
 */
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, ScrollView, Share, StyleSheet, Switch, Text, View } from 'react-native';
import { CalendarSync } from 'lucide-react-native';
import { feedUrls, localTimeZone, type CalFeed } from '@core/ical';
import { authMessage, getServerUrl } from '../lib/server';
import { calFeedApi } from '../lib/share';
import { useTheme } from '../lib/theme';
import { confirm, toast } from '../ui/dialogs';
import { Button } from '../ui/form';
import { Empty, Header } from '../ui/kit';
import { CalendarSyncSection } from '../ui/CalendarSyncSection';

export default function CalendarFeedScreen() {
  const t = useTheme();
  const [feed, setFeed] = useState<CalFeed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    calFeedApi.get().then(setFeed, (e) => setError(authMessage(e)));
  }, []);

  const run = async (f: () => Promise<CalFeed>) => {
    setBusy(true);
    try {
      setFeed(await f());
    } catch (e) {
      toast(authMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const set = (p: { tasks?: boolean; reminders?: boolean; reset?: boolean }) =>
    run(() => calFeedApi.set({ tz: localTimeZone(), tasks: p.tasks ?? feed?.tasks ?? true, reminders: p.reminders ?? feed?.reminders ?? true, reset: p.reset }));

  const urls = feed?.enabled && feed.token ? feedUrls(getServerUrl(), feed.token, feed.url) : null;

  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <Header back title="다른 캘린더와 연결" />
      {error ? (
        <Empty title="불러오지 못했습니다" body={error} />
      ) : !feed ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={t.accent} />
      ) : (
        <ScrollView contentContainerStyle={s.body}>
          <CalendarSyncSection />
          <View style={{ alignItems: 'center', marginTop: 8, marginBottom: 4, borderTopWidth: StyleSheet.hairlineWidth, borderColor: t.line, paddingTop: 16 }}><CalendarSync size={40} color={t.ink3} /></View>
          <Text style={[s.p, { color: t.ink2 }]}>
            구독 주소를 휴대폰이나 컴퓨터의 캘린더 앱에 '주소(URL)로 캘린더 추가'하면 이 앱의 일정이 그쪽에도 보입니다. 읽기 전용이고, 그쪽 앱이 몇 시간마다 새로 읽습니다.
          </Text>
          {!feed.enabled ? (
            <Button title="구독 주소 만들기" busy={busy} onPress={() => void set({})} />
          ) : (
            <>
              <Text selectable style={[s.url, { color: t.ink, borderColor: t.line, backgroundColor: t.app }]} accessibilityLabel="구독 주소">{urls!.https}</Text>
              <Button title="주소 보내기·복사" onPress={() => void Share.share({ message: urls!.https })} />
              <Button title="캘린더 앱에 추가" kind="plain" onPress={() => void Linking.openURL(urls!.webcal).catch(() => toast('이 기기에서 바로 열 수 있는 캘린더 앱이 없습니다. 주소를 복사해 캘린더 앱에 직접 추가하세요.'))} />
              <View style={[s.row, { borderColor: t.line }]}>
                <Text style={[s.label, { color: t.ink }]}>마감일이 있는 작업도 보내기</Text>
                <Switch value={feed.tasks} disabled={busy} onValueChange={(v) => void set({ tasks: v })} accessibilityLabel="작업도 보내기" />
              </View>
              <View style={[s.row, { borderColor: t.line }]}>
                <Text style={[s.label, { color: t.ink }]}>노트 리마인더도 보내기</Text>
                <Switch value={feed.reminders} disabled={busy} onValueChange={(v) => void set({ reminders: v })} accessibilityLabel="리마인더도 보내기" />
              </View>
              <Text style={{ color: t.ink3, fontSize: 12 }}>종일 일정 날짜는 이 기기 시간대({feed.tz})로 계산합니다. 구글 캘린더는 인터넷에서 열리는 https 주소만 읽을 수 있습니다.</Text>
              <Button
                title="새 주소 만들기"
                kind="plain"
                disabled={busy}
                onPress={async () => {
                  if (await confirm({ title: '새 구독 주소를 만들까요?', message: '지금 주소는 더 이상 열리지 않아서, 이미 추가한 캘린더 앱에는 새 주소로 다시 추가해야 합니다.', ok: '새 주소 만들기' })) await set({ reset: true });
                }}
              />
              <Button
                title="끄기"
                kind="plain"
                disabled={busy}
                onPress={async () => {
                  if (await confirm({ title: '구독 주소를 끌까요?', message: '추가해 둔 캘린더 앱에서 더 이상 일정이 새로 고쳐지지 않습니다.', ok: '끄기', danger: true })) await run(() => calFeedApi.off());
                }}
              />
            </>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  body: { padding: 20, gap: 12 },
  p: { fontSize: 14, lineHeight: 21 },
  url: { borderWidth: 1, borderRadius: 10, padding: 12, fontSize: 13 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10 },
  label: { fontSize: 15, flex: 1 },
});
