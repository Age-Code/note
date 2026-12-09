/**
 * 휴대폰 앱 잠금 화면 (모든 화면 위에 덮는다). 숫자 자판 + 지문·얼굴 인식.
 * 앱이 뒤로 가 있을 때는 앱 전환 화면에 노트가 비치지 않게 로고만 보인다.
 */
import { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Delete, Fingerprint } from 'lucide-react-native';
import { PIN_MAX, PIN_MIN, waitLabel } from '@core/appLock';
import { askBiometric, biometricKind, clearLock, lockState, tryUnlock, unlockedByBiometric, useAppLock } from '../lib/appLock';
import { getSession, signOut } from '../lib/server';
import { clearLocalData } from '../lib/store';
import { useTheme } from '../lib/theme';
import { confirm } from './dialogs';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'bio', '0', 'del'];

/** 숫자 자판 (잠금 화면과 암호 정하기 화면이 같이 쓴다) */
export function PinPad({ value, onChange, onDone, bio, disabled }: { value: string; onChange(v: string): void; onDone?(v: string): void; bio?: (() => void) | null; disabled?: boolean }) {
  const t = useTheme();
  const press = (k: string) => {
    if (disabled) return;
    if (k === 'del') return onChange(value.slice(0, -1));
    if (k === 'bio') return bio?.();
    if (value.length >= PIN_MAX) return;
    const v = value + k;
    onChange(v);
    if (v.length === PIN_MAX) onDone?.(v);
  };
  return (
    <View style={{ alignItems: 'center', gap: 18 }}>
      <View style={st.dots} accessibilityLabel={`${value.length}자리 입력함`}>
        {Array.from({ length: Math.max(PIN_MIN, value.length) }, (_, i) => (
          <View key={i} style={[st.dot, { borderColor: t.ink2, backgroundColor: i < value.length ? t.ink : 'transparent' }]} />
        ))}
      </View>
      <View style={st.pad}>
        {KEYS.map((k) => (
          k === 'bio' && !bio ? <View key={k} style={st.key} /> : (
            <Pressable
              key={k}
              accessibilityRole="button"
              accessibilityLabel={k === 'del' ? '지우기' : k === 'bio' ? '생체 인식으로 풀기' : k}
              disabled={disabled}
              onPress={() => press(k)}
              style={({ pressed }) => [st.key, k.length === 1 && { backgroundColor: pressed ? t.line : t.surface }, disabled && { opacity: 0.4 }]}
            >
              {k === 'del' ? <Delete size={24} color={t.ink} /> : k === 'bio' ? <Fingerprint size={26} color={t.accent} /> : <Text style={{ fontSize: 28, color: t.ink }}>{k}</Text>}
            </Pressable>
          )
        ))}
      </View>
    </View>
  );
}

export function AppLockOverlay() {
  const { config, locked, away } = useAppLock();
  const t = useTheme();
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [bio, setBio] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const state = lockState();
  const wait = Math.max(0, state.until - now);

  useEffect(() => {
    if (!locked || !config?.biometric) return;
    void biometricKind().then((k) => {
      setBio(k);
      if (k && !away) void askBiometric().then((ok) => ok && unlockedByBiometric());
    });
  }, [locked, config?.biometric, away]);
  useEffect(() => {
    if (!wait) return;
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, [wait > 0]);

  if (!config || (!locked && !away)) return null;
  if (!locked) {
    return (
      <View style={[StyleSheet.absoluteFill, st.center, { backgroundColor: t.panel }]}>
        <Image source={require('../../assets/icon.png')} style={st.logo} />
      </View>
    );
  }

  const submit = async (v: string) => {
    if (v.length < PIN_MIN || wait) return;
    const ok = await tryUnlock(v);
    setPin('');
    if (!ok) {
      const s = lockState();
      setNow(Date.now());
      setError(s.until > Date.now() ? `${s.fails}번 틀렸습니다.` : '암호가 맞지 않습니다.');
    } else setError(null);
  };

  const forgot = async () => {
    const ok = await confirm({
      title: '암호를 잊으셨나요?',
      message: getSession()
        ? '로그아웃하고 이 기기의 노트 사본을 지우면 잠금이 풀립니다. 서버의 노트는 남아 다시 로그인하면 받아집니다. 아직 서버에 올리지 못한 변경은 사라집니다.'
        : '이 기기에만 저장된 노트를 모두 지워야 잠금이 풀립니다. 지운 노트는 되살릴 수 없습니다.',
      ok: getSession() ? '로그아웃하고 풀기' : '모두 지우고 풀기',
      danger: true,
    });
    if (!ok) return;
    if (getSession()) await signOut();
    else clearLocalData();
    clearLock();
  };

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: t.panel }]} accessibilityViewIsModal accessibilityLabel="앱 잠금">
      <View style={[st.center, { flex: 1, gap: 22, paddingBottom: 30 }]}>
        <Image source={require('../../assets/icon.png')} style={st.logo} />
        <Text style={{ fontSize: 18, fontWeight: '600', color: t.ink }}>암호를 입력하세요</Text>
        <Text style={{ fontSize: 13, color: t.danger, minHeight: 18 }} accessibilityLiveRegion="polite">
          {wait ? `${waitLabel(wait)} 뒤에 다시 해 보세요.` : error ?? ''}
        </Text>
        <PinPad value={pin} onChange={(v) => { setPin(v); setError(null); }} onDone={(v) => void submit(v)} disabled={wait > 0} bio={config.biometric && bio ? () => void askBiometric().then((ok) => ok && unlockedByBiometric()) : null} />
        <View style={{ flexDirection: 'row', gap: 28, alignItems: 'center' }}>
          <Pressable accessibilityRole="button" onPress={() => void forgot()} hitSlop={8}><Text style={{ color: t.ink3, fontSize: 13 }}>암호를 잊었어요</Text></Pressable>
          <Pressable accessibilityRole="button" disabled={pin.length < PIN_MIN || wait > 0} onPress={() => void submit(pin)} hitSlop={8} style={{ opacity: pin.length < PIN_MIN || wait > 0 ? 0.35 : 1 }}>
            <Text style={{ color: t.accent, fontSize: 16, fontWeight: '600' }}>확인</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  logo: { width: 64, height: 64, borderRadius: 14 },
  dots: { flexDirection: 'row', gap: 14, height: 16 },
  dot: { width: 14, height: 14, borderRadius: 7, borderWidth: 1.5 },
  pad: { width: 270, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 14 },
  key: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center' },
});
