/**
 * 더보기 → 앱 잠금: 켜기(암호 두 번) · 잠글 때 · 지문/얼굴 인식 · 암호 바꾸기 · 지금 잠그기 · 끄기
 */
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { router } from 'expo-router';
import { checkPinFormat, LOCK_MINUTES, minutesLabel } from '@core/appLock';
import { biometricKind, checkPin, clearLock, lockNow, setLock, updateLock, useAppLock } from '../lib/appLock';
import { useTheme } from '../lib/theme';
import { toast } from '../ui/dialogs';
import { Button } from '../ui/form';
import { Chip } from '../ui/planner';
import { Header } from '../ui/kit';
import { PinPad } from '../ui/LockScreen';

type Step = { kind: 'menu' } | { kind: 'new'; first?: string } | { kind: 'off' } | { kind: 'change' };

export default function LockScreenSettings() {
  const t = useTheme();
  const { config } = useAppLock();
  const [step, setStep] = useState<Step>(config ? { kind: 'menu' } : { kind: 'new' });
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [bio, setBio] = useState<string | null>(null);
  const [minutes, setMinutes] = useState(config?.minutes ?? 5);
  useEffect(() => void biometricKind().then(setBio), []);

  const reset = (s: Step) => { setStep(s); setPin(''); setError(null); };

  const onPin = async (v: string) => {
    if (step.kind === 'new') {
      if (!step.first) {
        const err = checkPinFormat(v);
        if (err) { setError(err); setPin(''); return; }
        reset({ kind: 'new', first: v });
        return;
      }
      if (v !== step.first) { setError('두 암호가 다릅니다. 처음부터 다시 정하세요.'); setPin(''); setStep({ kind: 'new' }); return; }
      await setLock(v, config?.minutes ?? minutes, config?.biometric ?? !!bio);
      toast(config ? '잠금 암호를 바꿨습니다.' : '앱 잠금을 켰습니다.');
      reset({ kind: 'menu' });
      return;
    }
    if (!(await checkPin(v))) { setError('암호가 맞지 않습니다.'); setPin(''); return; }
    if (step.kind === 'off') { clearLock(); toast('앱 잠금을 껐습니다.'); router.back(); return; }
    if (step.kind === 'change') reset({ kind: 'new' });
  };

  const entering = step.kind !== 'menu';
  const prompt = step.kind === 'new' ? (step.first ? '한 번 더 입력하세요' : `새 암호 (숫자 ${4}~${8}자리)`) : '지금 암호를 입력하세요';
  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <Header back title="앱 잠금" />
      {entering ? (
        <View style={{ flex: 1, alignItems: 'center', paddingTop: 30, gap: 16 }}>
          <Text style={{ fontSize: 17, fontWeight: '600', color: t.ink }}>{prompt}</Text>
          <Text style={{ fontSize: 13, color: t.danger, minHeight: 18 }}>{error ?? ''}</Text>
          <PinPad value={pin} onChange={(v) => { setPin(v); setError(null); }} onDone={(v) => void onPin(v)} />
          <View style={{ flexDirection: 'row', gap: 28 }}>
            {config ? <Button title="취소" kind="plain" onPress={() => reset({ kind: 'menu' })} /> : null}
            <Button title={step.kind === 'new' && !step.first ? '다음' : '확인'} kind="plain" disabled={pin.length < 4} onPress={() => void onPin(pin)} />
          </View>
        </View>
      ) : config ? (
        <ScrollView contentContainerStyle={s.body}>
          <Text style={[s.p, { color: t.ink2 }]}>앱을 열 때, 그리고 앱을 떠났다가 아래 시간이 지나 돌아오면 암호를 묻습니다. 이 휴대폰에만 적용됩니다.</Text>
          <Text style={[s.label, { color: t.ink }]}>앱을 떠나면 잠그기</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {LOCK_MINUTES.map((m) => <Chip key={m} label={minutesLabel(m)} on={config.minutes === m} onPress={() => { updateLock({ minutes: m }); setMinutes(m); }} />)}
          </View>
          {bio ? (
            <View style={[s.row, { borderColor: t.line }]}>
              <Text style={[s.label, { color: t.ink, flex: 1 }]}>{bio}으로 풀기</Text>
              <Switch value={!!config.biometric} onValueChange={(v) => updateLock({ biometric: v })} accessibilityLabel={`${bio}으로 풀기`} />
            </View>
          ) : null}
          <Button title="지금 잠그기" kind="plain" onPress={lockNow} />
          <Button title="암호 바꾸기" kind="plain" onPress={() => reset({ kind: 'change' })} />
          <Button title="앱 잠금 끄기" kind="plain" onPress={() => reset({ kind: 'off' })} />
          <Text style={{ color: t.ink3, fontSize: 12, lineHeight: 18 }}>암호를 잊으면 로그아웃하고 이 기기의 사본을 지워야 풀 수 있습니다(서버의 노트는 남음). 화면 잠금이지 노트 암호화는 아니니, 노트 속 비밀은 '글 암호화'를 쓰세요.</Text>
        </ScrollView>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  body: { padding: 20, gap: 14 },
  p: { fontSize: 14, lineHeight: 21 },
  label: { fontSize: 15, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
});
