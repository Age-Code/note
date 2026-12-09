/**
 * 내 AI 키 (휴대폰) — 웹 환경설정 → AI 기능과 같은 서버(server/app/aikeys.py).
 * 이 계정의 AI 기능은 여기 넣은 키로, 키 주인의 요금으로 돈다. 키는 서버에 암호화해 두고 다시 보여 주지 않는다(앞뒤 몇 글자만).
 * 넣기·바꾸기·지우기와 한도 올리기·다시 켜기는 비밀번호(또는 메일 코드)와 2단계 코드를 다시 묻는다.
 */
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { KeyRound } from 'lucide-react-native';
import type { AiAccount, AiPrefs, AiProviderKind, Reauth } from '@core/ai';
import { aiApi, refreshAi } from '../lib/ai';
import { authMessage } from '../lib/server';
import { useTheme } from '../lib/theme';
import { toast } from '../ui/dialogs';
import { Button, Field } from '../ui/form';
import { Empty, Header } from '../ui/kit';

const ORDER: AiProviderKind[] = ['anthropic', 'openai', 'gemini', 'custom'];
const num = (n: number) => n.toLocaleString('ko-KR');

function raisesSpend(old: AiPrefs, n: AiPrefs): boolean {
  if (old.paused && !n.paused) return true;
  if (n.autoOcr && !old.autoOcr) return true;
  return (['dailyRequests', 'monthlyRequests', 'monthlyTokens'] as const).some((k) => (old[k] && !n[k]) || (old[k] && n[k] > old[k]));
}

function ReauthFields({ acc, value, onChange }: { acc: AiAccount; value: Reauth; onChange(v: Reauth): void }) {
  return (
    <>
      {acc.needs.password ? (
        <Field label="계정 비밀번호 (본인 확인)" secureTextEntry autoComplete="current-password" value={value.password ?? ''} onChangeText={(v) => onChange({ ...value, password: v })} />
      ) : (
        <>
          <Field label="메일로 받은 6자리 코드 (본인 확인)" keyboardType="number-pad" value={value.emailCode ?? ''} onChangeText={(v) => onChange({ ...value, emailCode: v })} />
          <Button title="확인 코드 메일 받기" kind="plain" onPress={() => void aiApi.emailCode().then(() => toast('메일을 보냈습니다.'), (e) => toast(authMessage(e)))} />
        </>
      )}
      {acc.needs.twoFactor ? <Field label="2단계 인증 코드" keyboardType="number-pad" value={value.code ?? ''} onChangeText={(v) => onChange({ ...value, code: v })} /> : null}
    </>
  );
}

export default function AiKeyScreen() {
  const t = useTheme();
  const [acc, setAcc] = useState<AiAccount | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  // 키 입력
  const [provider, setProvider] = useState<AiProviderKind>('anthropic');
  const [key, setKey] = useState('');
  const [model, setModel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [re, setRe] = useState<Reauth>({});
  // 한도
  const [prefs, setPrefs] = useState<AiPrefs | null>(null);

  const load = () => aiApi.account().then((a) => {
    setAcc(a);
    setPrefs(a.prefs);
    setProvider(a.key?.provider ?? 'anthropic');
    setModel(a.key?.model ?? '');
    setBaseUrl(a.key?.baseUrl ?? '');
    setError(null);
  }, (e) => setError(authMessage(e)));
  useEffect(() => { void load(); }, []);

  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    try {
      await f();
      setRe({});
      await load();
      await refreshAi(true);
    } catch (e) {
      toast(authMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (error) return <View style={{ flex: 1, backgroundColor: t.panel }}><Header back title="내 AI 키" /><Empty title="불러오지 못했습니다" body={error} /></View>;
  if (!acc || !prefs) return <View style={{ flex: 1, backgroundColor: t.panel }}><Header back title="내 AI 키" /><ActivityIndicator style={{ marginTop: 40 }} color={t.accent} /></View>;

  const spec = acc.providers[provider];
  const showForm = !acc.key || editing;
  const prefsChanged = JSON.stringify(prefs) !== JSON.stringify(acc.prefs);
  const needRe = raisesSpend(acc.prefs, prefs);
  const u = acc.usage;

  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <Header back title="내 AI 키" />
      <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
        <View style={{ alignItems: 'center' }}><KeyRound size={36} color={acc.key ? t.accent : t.ink3} /></View>
        <Text style={[s.p, { color: t.ink2 }]}>
          AI 기능은 이 계정에 넣은 키로, 그 키 주인의 요금으로 동작합니다. 다른 사람(공유 노트 편집자 포함)은 이 키를 쓸 수 없습니다. 키는 서버에 암호화해 두고 다시 보여 주지 않습니다.
        </Text>
        {!acc.userKeys ? <Text style={[s.p, { color: t.ink3 }]}>이 서버는 계정별 AI 키를 받지 않습니다.</Text> : null}

        {acc.key && !editing ? (
          <View style={[s.card, { borderColor: t.line, backgroundColor: t.app }]}>
            <Text style={[s.h, { color: t.ink }]}>{acc.providers[acc.key.provider]?.label}</Text>
            <Text style={[s.small, { color: t.ink3 }]} accessibilityLabel="저장된 키 앞뒤">키 {acc.key.hint || '(키 없음)'} · 모델 {acc.key.model}</Text>
            {acc.key.broken ? <Text style={[s.small, { color: t.danger }]}>키를 풀 수 없습니다. 다시 넣어 주세요.</Text> : null}
            <Button title="키 바꾸기" kind="plain" onPress={() => setEditing(true)} />
          </View>
        ) : null}

        {acc.userKeys && showForm ? (
          <>
            <Text style={[s.h, { color: t.ink }]}>AI 회사</Text>
            {ORDER.map((p) => (
              <Pressable key={p} accessibilityRole="radio" accessibilityState={{ selected: provider === p }} onPress={() => { setProvider(p); setModel(acc.key?.provider === p ? acc.key.model : ''); }} style={[s.radio, { borderColor: provider === p ? t.accent : t.line, backgroundColor: t.app }]}>
                <Text style={{ color: t.ink, fontSize: 14 }}>{acc.providers[p].label}{p === 'anthropic' ? '  · 추천' : ''}</Text>
              </Pressable>
            ))}
            {provider === 'custom' ? <Field label="AI 서버 주소 (…/v1)" autoCapitalize="none" autoCorrect={false} value={baseUrl} onChangeText={setBaseUrl} placeholder="https://openrouter.ai/api/v1" /> : null}
            <Field label={`API 키${acc.key?.provider === provider ? ' (비우면 그대로)' : ''}`} secureTextEntry autoCapitalize="none" autoCorrect={false} value={key} onChangeText={setKey} placeholder={provider === 'anthropic' ? 'sk-ant-…' : ''} />
            {spec.console ? <Text style={[s.link, { color: t.accent }]} onPress={() => void Linking.openURL(spec.console)}>키 만들기 ({spec.console.replace('https://', '').split('/')[0]})</Text> : null}
            <Field label={`모델${spec.model ? ` (비우면 ${spec.model})` : ''}`} autoCapitalize="none" autoCorrect={false} value={model} onChangeText={setModel} />
            <Text style={[s.small, { color: t.ink3 }]}>쓴 만큼 이 키의 계정으로 요금이 나갑니다.{provider === 'anthropic' ? ' 잔액·사용량은 console.anthropic.com에서 봅니다.' : ''} 저장 전에 키가 맞는지 실제로 확인하고, 바꾸면 계정 메일로 알림이 갑니다.</Text>
            <ReauthFields acc={acc} value={re} onChange={setRe} />
            <Button title={busy ? '키 확인 중…' : '확인하고 저장'} busy={busy} onPress={() => void run(async () => {
              await aiApi.saveKey({ provider, key: key.trim(), model: model.trim(), baseUrl: baseUrl.trim(), sttModel: acc.key?.provider === provider ? acc.key.sttModel : spec.stt, embedModel: acc.key?.provider === provider ? acc.key.embedModel : spec.embed, ...re });
              setKey('');
              setEditing(false);
              toast('키를 저장했습니다.');
            })} />
            {acc.key ? <Button title="키 지우기" kind="plain" disabled={busy} onPress={() => void run(async () => { await aiApi.deleteKey(re); setEditing(false); toast('키를 지웠습니다.'); })} /> : null}
            {editing ? <Button title="취소" kind="plain" onPress={() => setEditing(false)} /> : null}
          </>
        ) : null}

        {acc.key ? (
          <>
            <Text style={[s.h, { color: t.ink }]}>한도·멈춤 (0은 제한 없음)</Text>
            <View style={s.row}>
              <Text style={{ color: t.ink, flex: 1 }}>AI 멈춤</Text>
              <Switch value={prefs.paused} onValueChange={(v) => setPrefs({ ...prefs, paused: v })} accessibilityLabel="AI 멈춤" />
            </View>
            <Field label="하루 요청 수" keyboardType="number-pad" value={String(prefs.dailyRequests)} onChangeText={(v) => setPrefs({ ...prefs, dailyRequests: Math.max(0, parseInt(v, 10) || 0) })} />
            <Field label="한 달 요청 수" keyboardType="number-pad" value={String(prefs.monthlyRequests)} onChangeText={(v) => setPrefs({ ...prefs, monthlyRequests: Math.max(0, parseInt(v, 10) || 0) })} />
            <Field label="한 달 토큰" keyboardType="number-pad" value={String(prefs.monthlyTokens)} onChangeText={(v) => setPrefs({ ...prefs, monthlyTokens: Math.max(0, parseInt(v, 10) || 0) })} />
            <View style={s.row}>
              <Text style={{ color: t.ink, flex: 1 }}>사진·PDF 자동 글자 인식</Text>
              <Switch value={prefs.autoOcr} onValueChange={(v) => setPrefs({ ...prefs, autoOcr: v })} accessibilityLabel="자동 글자 인식" />
            </View>
            {prefsChanged && needRe && !showForm ? <ReauthFields acc={acc} value={re} onChange={setRe} /> : null}
            {prefsChanged ? <Button title="한도 저장" busy={busy} onPress={() => void run(async () => { await aiApi.savePrefs({ ...prefs, ...(needRe ? re : {}) }); toast('저장했습니다.'); })} /> : null}

            <Text style={[s.h, { color: t.ink }]}>사용량 (내 키)</Text>
            <Text style={[s.p, { color: t.ink2 }]}>
              오늘 {num(u.today)}{prefs.dailyRequests ? ` / ${num(prefs.dailyRequests)}` : ''}번 · 이달 {num(u.month)}{prefs.monthlyRequests ? ` / ${num(prefs.monthlyRequests)}` : ''}번 · 이달 토큰 {num(u.tokens)}{prefs.monthlyTokens ? ` / ${num(prefs.monthlyTokens)}` : ''}
            </Text>
            {acc.recent.slice(0, 8).map((r, i) => (
              <Text key={i} style={[s.small, { color: r.status === 'error' ? t.danger : t.ink3 }]}>
                {new Date(r.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · {r.feature} · {num(r.inputTokens + r.outputTokens)} 토큰{r.status === 'error' ? ' · 실패' : ''}
              </Text>
            ))}
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  body: { padding: 20, gap: 10, paddingBottom: 60 },
  p: { fontSize: 14, lineHeight: 21 },
  small: { fontSize: 12, lineHeight: 18 },
  link: { fontSize: 13 },
  h: { fontSize: 16, fontWeight: '600', marginTop: 8 },
  card: { borderWidth: 1, borderRadius: 10, padding: 12, gap: 4 },
  radio: { borderWidth: 1, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
