/**
 * 처음 실행: 서버 주소를 묻는다(데스크톱 앱과 같은 흐름). 서버 없이 이 기기에서만 쓸 수도 있다.
 * 더보기 → 서버에서 다시 열면 주소를 바꾼다.
 */
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { chooseLocalOnly, getMode, getServerUrl, getSession, normalizeUrl, probeServer, setServer } from '../lib/server';
import { useTheme } from '../lib/theme';
import { Logo } from '../ui/kit';
import { Button, Field } from '../ui/form';
import { toast } from '../ui/dialogs';

export default function Welcome() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const first = !getMode();
  const [url, setUrl] = useState(getServerUrl());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const loggedIn = !!getSession();

  const connect = async () => {
    const u = normalizeUrl(url);
    if (!u) return setErr('서버 주소를 입력하세요.');
    setBusy(true);
    setErr(null);
    const r = await probeServer(u);
    setBusy(false);
    if (r === 'unreachable') return setErr('서버에 연결하지 못했습니다. 주소와 포트, 휴대폰이 같은 네트워크(또는 인터넷)에 있는지 확인하세요.');
    if (r === 'not-note') return setErr('note 서버가 아닙니다. 주소를 확인하세요 (예: http://192.168.0.10:8000).');
    setServer(u);
    toast('서버에 연결했습니다');
    router.replace('/login');
  };

  const local = () => {
    chooseLocalOnly();
    router.replace('/');
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: t.app }}>
      <ScrollView contentContainerStyle={[s.wrap, { paddingTop: insets.top + 48, paddingBottom: insets.bottom + 24 }]} keyboardShouldPersistTaps="handled">
        <View style={s.brand}>
          <Logo size={64} />
          <Text style={[s.name, { color: t.ink }]}>note</Text>
          <Text style={[s.lead, { color: t.ink2 }]}>{first ? '노트를 어디에 둘지 정하세요.' : '서버 주소'}</Text>
        </View>
        {loggedIn ? (
          <Text style={[s.help, { color: t.ink2 }]}>로그인한 동안에는 서버를 바꿀 수 없습니다. 더보기에서 로그아웃한 뒤 바꾸세요.</Text>
        ) : (
          <>
            <Field
              label="서버 주소"
              value={url}
              onChangeText={setUrl}
              placeholder="예: 192.168.0.10:8000 또는 https://note.example.com"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="go"
              onSubmitEditing={connect}
            />
            <Text style={[s.help, { color: t.ink3 }]}>라즈베리파이 등에서 돌리는 note 서버 주소입니다. 연결하면 로그인해서 웹·데스크톱과 노트를 맞춥니다.</Text>
            {err ? <Text style={[s.err, { color: t.danger }]}>{err}</Text> : null}
            <Button title="연결" onPress={connect} busy={busy} />
            <View style={[s.or, { borderTopColor: t.line }]} />
            <Button title="서버 없이 이 기기에서만 쓰기" kind="plain" onPress={local} />
            <Text style={[s.help, { color: t.ink3, textAlign: 'center' }]}>나중에 더보기 → 서버에서 연결할 수 있습니다.</Text>
          </>
        )}
        {!first ? <Button title="닫기" kind="plain" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} /> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  wrap: { paddingHorizontal: 24, maxWidth: 480, width: '100%', alignSelf: 'center' },
  brand: { alignItems: 'center', marginBottom: 28, gap: 8 },
  name: { fontSize: 30, fontWeight: '800', letterSpacing: -0.5 },
  lead: { fontSize: 15 },
  help: { fontSize: 13, lineHeight: 19, marginTop: 8 },
  err: { fontSize: 14, marginTop: 10, lineHeight: 20 },
  or: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 24, marginBottom: 4 },
});
