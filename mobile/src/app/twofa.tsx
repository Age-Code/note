/**
 * 2단계 인증 (휴대폰) — 웹 설정 창과 같은 서버(server/app/twofa.py).
 * 켜기: 비밀번호(없는 계정은 메일 코드)로 본인 확인 → 비밀 키를 받아 이 휴대폰의 인증 앱에 바로 넣거나(otpauth 주소 열기) 키를 직접 적은 뒤, 지금 코드로 확인한다.
 * 켜지면 복구 코드 10개를 한 번만 보여 준다. 끄려면 지금 코드(또는 복구 코드)가 필요하다.
 */
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { ShieldCheck } from 'lucide-react-native';
import { groupSecret, type TwoFactorReauth, type TwoFactorStatus } from '@core/twofa';
import { authMessage, twoFactorApi } from '../lib/server';
import { useTheme } from '../lib/theme';
import { prompt, toast } from '../ui/dialogs';
import { Button, Field } from '../ui/form';
import { Empty, Header } from '../ui/kit';

export default function TwoFactorScreen() {
  const t = useTheme();
  const [status, setStatus] = useState<TwoFactorStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [re, setRe] = useState<TwoFactorReauth>({});
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => twoFactorApi.status().then(setStatus, (e) => setError(authMessage(e)));
  useEffect(() => { void load(); }, []);

  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    try {
      await f();
    } catch (e) {
      toast(authMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const start = () => run(async () => { setSetup(await twoFactorApi.setup(re)); setRe({}); setCode(''); });
  const enable = () => run(async () => {
    const r = await twoFactorApi.enable(code.trim());
    setSetup(null);
    setCodes(r.recoveryCodes);
    await load();
  });
  const disable = async () => {
    const c = await prompt({ title: '2단계 인증 끄기', message: '인증 앱의 지금 코드(또는 복구 코드)를 넣으세요.', placeholder: '123456', ok: '끄기' });
    if (c == null) return;
    await run(async () => { await twoFactorApi.disable(c.trim()); setCodes(null); await load(); toast('2단계 인증을 껐습니다.'); });
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <Header back title="2단계 인증" />
      {error ? (
        <Empty title="불러오지 못했습니다" body={error} />
      ) : !status ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={t.accent} />
      ) : (
        <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
          <View style={{ alignItems: 'center' }}><ShieldCheck size={40} color={status.enabled ? t.accent : t.ink3} /></View>
          <Text style={[s.p, { color: t.ink2 }]}>
            켜 두면 비밀번호나 Google로 로그인한 뒤 인증 앱(Google Authenticator, Microsoft Authenticator, 1Password 등)의 6자리 코드를 한 번 더 넣습니다. 비밀번호가 새어도 계정을 지킬 수 있습니다.
          </Text>
          {codes ? (
            <>
              <Text style={[s.h, { color: t.ink }]}>복구 코드 — 지금 한 번만 보입니다</Text>
              <Text style={[s.p, { color: t.ink2 }]}>휴대폰을 잃어버리면 코드 대신 이것 하나를 넣어 로그인합니다(각각 한 번씩). 안전한 곳에 저장하세요.</Text>
              <Text selectable style={[s.mono, { color: t.ink, borderColor: t.line, backgroundColor: t.app }]} accessibilityLabel="복구 코드">{codes.join('\n')}</Text>
              <Button title="복구 코드 보내기·저장" onPress={() => void Share.share({ message: `note 복구 코드\n${codes.join('\n')}` })} />
              <Button title="다 저장했어요" kind="plain" onPress={() => setCodes(null)} />
            </>
          ) : status.enabled ? (
            <>
              <Text style={[s.h, { color: t.ink }]}>켜져 있습니다</Text>
              <Text style={[s.p, { color: t.ink2 }]}>남은 복구 코드 {status.recoveryLeft}개</Text>
              <Button title="2단계 인증 끄기" kind="plain" disabled={busy} onPress={() => void disable()} />
            </>
          ) : setup ? (
            <>
              <Text style={[s.h, { color: t.ink }]}>1. 인증 앱에 추가</Text>
              <Button title="이 휴대폰의 인증 앱에 추가" onPress={() => void Linking.openURL(setup.uri).catch(() => toast('열 수 있는 인증 앱이 없습니다. 아래 키를 인증 앱에 직접 넣으세요.'))} />
              <Text style={[s.p, { color: t.ink2 }]}>또는 인증 앱에서 '설정 키 입력'을 고르고 이 키를 넣으세요(시간 기준).</Text>
              <Text selectable style={[s.mono, { color: t.ink, borderColor: t.line, backgroundColor: t.app }]} accessibilityLabel="비밀 키">{groupSecret(setup.secret)}</Text>
              <Text style={[s.h, { color: t.ink }]}>2. 지금 코드 넣기</Text>
              <Field label="인증 앱의 6자리 코드" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} placeholder="123456" />
              <Button title="확인하고 켜기" busy={busy} disabled={code.trim().length !== 6} onPress={() => void enable()} />
              <Button title="취소" kind="plain" onPress={() => setSetup(null)} />
            </>
          ) : (
            <>
              <Text style={[s.p, { color: t.ink3 }]}>본인 확인: 로그인이 남아 있는 다른 기기에서 남이 켜지 못하게 {status.hasPassword === false ? '메일로 받은 코드' : '비밀번호'}를 다시 묻습니다.</Text>
              {status.hasPassword === false ? (
                <>
                  <Field label="메일로 받은 6자리 코드" value={re.emailCode ?? ''} onChangeText={(v) => setRe({ emailCode: v })} keyboardType="number-pad" maxLength={6} />
                  <Button title="코드 받기" kind="plain" onPress={() => void twoFactorApi.emailCode().then(() => toast('계정 메일로 코드를 보냈습니다.'), (e) => toast(authMessage(e)))} />
                </>
              ) : (
                <Field label="계정 비밀번호" value={re.password ?? ''} onChangeText={(v) => setRe({ password: v })} secureTextEntry autoComplete="current-password" textContentType="password" />
              )}
              <Button title="2단계 인증 켜기" busy={busy} disabled={!(re.password || re.emailCode?.trim())} onPress={() => void start()} />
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
  h: { fontSize: 16, fontWeight: '600', marginTop: 6 },
  mono: { borderWidth: 1, borderRadius: 10, padding: 12, fontSize: 16, fontFamily: 'monospace', letterSpacing: 1 },
});
