/**
 * 구글·아웃룩 캘린더 양방향 연결 (휴대폰 '다른 캘린더와 연결' 화면 위쪽).
 * 연결하기 → 브라우저에서 로그인·허용 → 확인 화면에서 '연결하기' → 앱으로 돌아오면 목록을 다시 읽는다.
 */
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Linking, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { Plus, RefreshCw, Unplug } from 'lucide-react-native';
import { ProviderLogo } from './ProviderLogo';
import { PROVIDER_LABEL, syncedAgo, type CalProvider, type CalSyncState } from '@core/calsync';
import { localTimeZone } from '@core/ical';
import { authMessage, sync } from '../lib/server';
import { calSyncApi } from '../lib/share';
import { useTheme } from '../lib/theme';
import { confirm, toast } from './dialogs';

export function CalendarSyncSection() {
  const t = useTheme();
  const [state, setState] = useState<CalSyncState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    calSyncApi.list().then((s) => { setState(s); setError(null); }, (e) => setError(authMessage(e)));
  }, []);
  useEffect(() => {
    load();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') { load(); void sync.syncNow(); }
    });
    return () => sub.remove();
  }, [load]);

  const connect = async (p: CalProvider) => {
    setBusy(p);
    try {
      await Linking.openURL(await calSyncApi.start(p, localTimeZone()));
      toast("브라우저에서 허용하고 '연결하기'를 누른 뒤 이 앱으로 돌아오세요.");
    } catch (e) {
      toast(authMessage(e));
    } finally {
      setBusy(null);
    }
  };

  if (error) return <Text style={{ color: t.danger, fontSize: 13 }}>{error}</Text>;
  if (!state) return <ActivityIndicator color={t.accent} />;
  const enabled = (Object.keys(state.providers) as CalProvider[]).filter((p) => state.providers[p]);
  return (
    <View style={{ gap: 10 }} accessibilityLabel="구글·아웃룩 캘린더와 같이 쓰기">
      <Text style={[s.h, { color: t.ink }]}>구글·아웃룩 캘린더와 같이 쓰기</Text>
      <Text style={[s.p, { color: t.ink2 }]}>
        계정을 연결하면 그 캘린더 일정이 이 앱에 들어오고, 여기서 고치거나 지운 일정도 그쪽에 반영됩니다. 서버가 몇 분마다 맞춥니다.
      </Text>
      {state.accounts.map((a) => (
        <View key={a.id} style={[s.card, { borderColor: t.line }]} accessibilityLabel={`${a.label} ${a.email}`}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: t.ink, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>{a.label} · {a.email || '계정'}</Text>
              <Text style={{ color: a.lastError ? t.danger : t.ink3, fontSize: 12 }}>{a.lastError ?? syncedAgo(a.lastSync)}</Text>
            </View>
            <Pressable
              accessibilityLabel="지금 맞추기"
              disabled={!!busy}
              hitSlop={8}
              onPress={async () => {
                setBusy(a.id);
                try {
                  await sync.syncNow();
                  const r = await calSyncApi.sync(a.id);
                  await sync.syncNow();
                  toast(r.pulled + r.pushed + r.deleted ? `가져옴 ${r.pulled} · 보냄 ${r.pushed} · 지움 ${r.deleted}` : '이미 같습니다.');
                } catch (e) {
                  toast(authMessage(e));
                } finally {
                  setBusy(null);
                  load();
                }
              }}
            >{busy === a.id ? <ActivityIndicator color={t.accent} /> : <RefreshCw size={20} color={t.ink2} />}</Pressable>
            <Pressable
              accessibilityLabel="연결 끊기"
              disabled={!!busy}
              hitSlop={8}
              onPress={async () => {
                if (!(await confirm({ title: `${a.label} 연결을 끊을까요?`, message: '더 이상 양쪽 일정이 맞춰지지 않습니다. 이미 가져온 일정은 남습니다.', ok: '끊기', danger: true }))) return;
                try { await calSyncApi.disconnect(a.id, true); } catch (e) { toast(authMessage(e)); }
                load();
              }}
            ><Unplug size={20} color={t.ink2} /></Pressable>
          </View>
          <View style={s.row}>
            <Text style={{ color: t.ink, fontSize: 14, flex: 1 }}>이 앱에서 만든 새 일정도 여기에 넣기</Text>
            <Switch
              value={a.pushNew}
              accessibilityLabel="새 일정 보내기"
              onValueChange={async (v) => { try { await calSyncApi.setPushNew(a.id, v); } catch (e) { toast(authMessage(e)); } load(); }}
            />
          </View>
        </View>
      ))}
      {enabled.length ? (
        enabled.map((p) => (
          <Pressable key={p} accessibilityRole="button" accessibilityLabel={`${PROVIDER_LABEL[p]} 연결`} disabled={!!busy} onPress={() => void connect(p)} style={[s.connect, { borderColor: t.line, opacity: busy && busy !== p ? 0.5 : 1 }]}>
            {busy === p ? <ActivityIndicator color={t.accent} /> : <ProviderLogo provider={p} />}
            <Text style={{ color: t.ink, fontSize: 15, fontWeight: '600', flex: 1 }}>{PROVIDER_LABEL[p]}</Text>
            <Plus size={18} color={t.ink2} />
          </Pressable>
        ))
      ) : (
        <Text style={{ color: t.ink3, fontSize: 12, lineHeight: 18 }}>
          서버에 구글·아웃룩 연결 키가 아직 없습니다. 서버 설정(docs/raspberry-pi.md '캘린더 연결')을 마치면 여기서 연결할 수 있습니다. 그 전에는 아래 구독 주소를 쓰세요.
        </Text>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  h: { fontSize: 16, fontWeight: '600' },
  p: { fontSize: 14, lineHeight: 21 },
  card: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  connect: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, minHeight: 44 },
});
