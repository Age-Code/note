/** 로그인·가입 (자체 서버, 이메일 + 비밀번호). 로그인하지 않고 이 기기에서만 쓸 수도 있다. */
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { authMessage, getServerUrl, sendPasswordReset, signIn, signUp } from '../lib/server';
import { activeNotes } from '../lib/store';
import { useTheme } from '../lib/theme';
import { Logo } from '../ui/kit';
import { Button, Field } from '../ui/form';
import { toast } from '../ui/dialogs';

export default function Login() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const local = activeNotes().length;

  const submit = async () => {
    if (!email.trim() || !pw) return setErr('이메일과 비밀번호를 입력하세요.');
    setBusy(true);
    setErr(null);
    try {
      if (mode === 'in') await signIn(email, pw);
      else await signUp(email, pw);
      toast(mode === 'in' ? '로그인했습니다. 노트를 맞추는 중…' : '가입했습니다');
      router.replace('/');
    } catch (e) {
      setErr(authMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    if (!email.trim()) return setErr('비밀번호를 재설정할 이메일을 먼저 입력하세요.');
    try {
      await sendPasswordReset(email);
      toast('재설정 메일을 보냈습니다. 메일의 링크는 웹에서 엽니다.');
    } catch (e) {
      setErr(authMessage(e));
    }
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: t.app }}>
      <ScrollView contentContainerStyle={[s.wrap, { paddingTop: insets.top + 40, paddingBottom: insets.bottom + 24 }]} keyboardShouldPersistTaps="handled">
        <View style={s.brand}>
          <Logo size={52} />
          <Text style={[s.title, { color: t.ink }]}>{mode === 'in' ? '로그인' : '계정 만들기'}</Text>
          <Text style={[s.server, { color: t.ink3 }]} numberOfLines={1}>{getServerUrl()}</Text>
        </View>
        <Field label="이메일" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" textContentType="username" />
        <Field label="비밀번호" value={pw} onChangeText={setPw} secureTextEntry autoComplete={mode === 'in' ? 'current-password' : 'new-password'} textContentType={mode === 'in' ? 'password' : 'newPassword'} onSubmitEditing={submit} returnKeyType="go" placeholder={mode === 'up' ? '8자 이상' : undefined} />
        {err ? <Text style={[s.err, { color: t.danger }]}>{err}</Text> : null}
        {local > 0 ? <Text style={[s.help, { color: t.ink3 }]}>{`이 기기에 있는 노트 ${local}개는 처음 로그인한 계정으로 올라갑니다.`}</Text> : null}
        <Button title={mode === 'in' ? '로그인' : '가입'} onPress={submit} busy={busy} />
        <View style={s.links}>
          <Pressable onPress={() => { setMode(mode === 'in' ? 'up' : 'in'); setErr(null); }}>
            <Text style={[s.link, { color: t.accent }]}>{mode === 'in' ? '계정 만들기' : '이미 계정이 있어요'}</Text>
          </Pressable>
          {mode === 'in' ? (
            <Pressable onPress={reset}>
              <Text style={[s.link, { color: t.accent }]}>비밀번호를 잊었어요</Text>
            </Pressable>
          ) : null}
        </View>
        <View style={[s.or, { borderTopColor: t.line }]} />
        <Button title="로그인하지 않고 이 기기에서만 쓰기" kind="plain" onPress={() => router.replace('/')} />
        <Button title="서버 주소 바꾸기" kind="plain" onPress={() => router.push('/welcome')} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  wrap: { paddingHorizontal: 24, maxWidth: 480, width: '100%', alignSelf: 'center' },
  brand: { alignItems: 'center', marginBottom: 16, gap: 8 },
  title: { fontSize: 24, fontWeight: '800' },
  server: { fontSize: 13 },
  err: { fontSize: 14, marginTop: 10, lineHeight: 20 },
  help: { fontSize: 13, lineHeight: 19, marginTop: 10 },
  links: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 16 },
  link: { fontSize: 14, fontWeight: '600' },
  or: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 20, marginBottom: 4 },
});
