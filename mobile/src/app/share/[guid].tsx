/**
 * 공유 화면 (명세 ③ §6, 휴대폰): 사람 초대(보기 / 편집 / 편집·초대), 권한 바꾸기·끊기,
 * 노트는 일반 액세스(초대한 사람만 / 링크 보기 / 링크 편집)와 링크 보내기까지. 웹 ShareDialog와 같은 서버 API.
 */
import { KAV_BEHAVIOR } from '../../lib/keyboard';
import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { ChevronDown, Globe, Lock, Send, UserPlus, X } from 'lucide-react-native';
import { LINK_LABEL, PERSON_LABEL, type LinkPermission, type PersonPermission, type ShareInfo } from '@core/sharing';
import { authMessage } from '../../lib/server';
import { linkFor, shareApi } from '../../lib/share';
import { useTheme } from '../../lib/theme';
import { Header, Section } from '../../ui/kit';
import { sheet, toast } from '../../ui/dialogs';

const LINK_HELP: Record<LinkPermission | 'none', string> = {
  none: '초대한 사람만 로그인해서 열 수 있습니다.',
  view: '링크가 있으면 로그인하지 않아도 볼 수 있습니다.',
  edit: '링크가 있으면 로그인하지 않아도 고칠 수 있습니다.',
};

export default function ShareScreen() {
  const { guid, owner, kind = 'note', title = '' } = useLocalSearchParams<{ guid: string; owner: string; kind?: 'note' | 'notebook'; title?: string }>();
  const t = useTheme();
  const nb = kind === 'notebook';
  const ops = nb
    ? { info: shareApi.notebookInfo.bind(shareApi), invite: shareApi.notebookInvite.bind(shareApi), remove: shareApi.notebookRemove.bind(shareApi) }
    : { info: shareApi.info.bind(shareApi), invite: shareApi.invite.bind(shareApi), remove: shareApi.remove.bind(shareApi) };
  const [info, setInfo] = useState<ShareInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [perm, setPerm] = useState<PersonPermission>('modify');
  const [busy, setBusy] = useState(false);

  const load = () => ops.info(owner, guid).then(setInfo, (e) => setError(authMessage(e)));
  useEffect(() => {
    void load();
  }, [owner, guid]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (e) {
      toast(authMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const invite = () => {
    const v = email.trim();
    if (!v) return;
    void run(async () => {
      await ops.invite(owner, guid, v, perm);
      setEmail('');
      toast(`${v} 님과 공유했습니다. 그 주소로 로그인하면 '나와 공유됨'에 보입니다.`);
    });
  };

  const pickPerm = (cur: PersonPermission, onPick: (p: PersonPermission) => void, heading: string) =>
    sheet((['read', 'modify', 'full'] as const).map((k) => ({ label: PERSON_LABEL[k], selected: k === cur, onPress: () => onPick(k) })), heading);

  const linkPerm: LinkPermission | 'none' = info?.link?.permission ?? 'none';
  const sendLink = (token: string) => void Share.share({ message: linkFor(token), title: title || '공유한 노트' });

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.app }} behavior={KAV_BEHAVIOR}>
      <Header back title={nb ? '노트북 공유' : '노트 공유'} sub={title || '제목 없음'} />
      {error ? (
        <Text style={[s.error, { color: t.danger }]}>{error}</Text>
      ) : !info ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={t.accent} />
      ) : (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 40 }}>
          <Section title="사람 초대" />
          <View style={[s.inviteBox, { backgroundColor: t.panel, borderColor: t.line }]}>
            <TextInput
              value={email}
              onChangeText={setEmail}
              placeholder="이메일 주소"
              placeholderTextColor={t.ink3}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="send"
              onSubmitEditing={invite}
              accessibilityLabel="초대할 이메일"
              style={[s.input, { color: t.ink, borderColor: t.line }]}
            />
            <View style={s.inviteRow}>
              <Pressable onPress={() => pickPerm(perm, setPerm, '초대 권한')} style={[s.permBtn, { borderColor: t.line }]} accessibilityRole="button" accessibilityLabel={`초대 권한: ${PERSON_LABEL[perm]}`}>
                <Text style={{ color: t.ink2, fontSize: 14 }}>{PERSON_LABEL[perm]}</Text>
                <ChevronDown size={14} color={t.ink3} />
              </Pressable>
              <Pressable
                onPress={invite}
                disabled={busy || !email.trim()}
                style={({ pressed }) => [s.inviteBtn, { backgroundColor: t.primary, opacity: busy || !email.trim() ? 0.5 : pressed ? 0.85 : 1 }]}
                accessibilityRole="button"
                accessibilityLabel="초대"
              >
                <UserPlus size={16} color="#fff" />
                <Text style={s.inviteText}>초대</Text>
              </Pressable>
            </View>
          </View>

          <Section title="접근할 수 있는 사람" />
          <Person email={info.ownerEmail} right={<Text style={{ color: t.ink3, fontSize: 13 }}>소유자</Text>} />
          {info.people.map((p) => (
            <Person
              key={p.email}
              email={p.email}
              right={
                <>
                  <Pressable onPress={() => pickPerm(p.permission, (v) => void run(() => ops.invite(owner, guid, p.email, v)), p.email)} style={s.permInline} accessibilityRole="button" accessibilityLabel={`${p.email} 권한: ${PERSON_LABEL[p.permission]}`}>
                    <Text style={{ color: t.ink2, fontSize: 13 }}>{PERSON_LABEL[p.permission]}</Text>
                    <ChevronDown size={12} color={t.ink3} />
                  </Pressable>
                  <Pressable onPress={() => void run(() => ops.remove(owner, guid, p.email))} hitSlop={8} accessibilityRole="button" accessibilityLabel={`${p.email} 공유 끊기`}>
                    <X size={18} color={t.ink3} />
                  </Pressable>
                </>
              }
            />
          ))}

          {nb ? (
            <Text style={[s.note, { color: t.ink3 }]}>
              초대한 사람은 이 노트북의 모든 노트(앞으로 넣는 노트 포함)를 같은 권한으로 엽니다. 편집 권한이 있으면 새 노트도 만들 수 있습니다. 링크 공유는 노트마다 따로 켭니다.
            </Text>
          ) : (
            <>
              <Section title="일반 액세스" />
              <Pressable
                onPress={() => sheet((['none', 'view', 'edit'] as const).map((k) => ({ label: LINK_LABEL[k], selected: k === linkPerm, onPress: () => void run(() => shareApi.setLink(owner, guid, k)) })), '일반 액세스')}
                style={[s.linkRow, { backgroundColor: t.panel, borderBottomColor: t.line }]}
                accessibilityRole="button"
                accessibilityLabel={`일반 액세스: ${LINK_LABEL[linkPerm]}`}
              >
                <View style={[s.avatar, { backgroundColor: t.surface }]}>{linkPerm === 'none' ? <Lock size={16} color={t.ink2} /> : <Globe size={16} color={t.ink2} />}</View>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <Text style={{ color: t.ink, fontSize: 15, fontWeight: '600' }}>{LINK_LABEL[linkPerm]}</Text>
                    <ChevronDown size={14} color={t.ink3} />
                  </View>
                  <Text style={{ color: t.ink3, fontSize: 12, marginTop: 2 }}>{LINK_HELP[linkPerm]}</Text>
                </View>
              </Pressable>
              {info.link ? (
                <View style={[s.linkBox, { backgroundColor: t.panel, borderBottomColor: t.line }]}>
                  <Text selectable style={{ color: t.ink2, fontSize: 12, lineHeight: 17 }} numberOfLines={3}>{linkFor(info.link.token)}</Text>
                  <Pressable onPress={() => sendLink(info.link!.token)} style={[s.sendBtn, { borderColor: t.line }]} accessibilityRole="button" accessibilityLabel="링크 보내기">
                    <Send size={14} color={t.accent} />
                    <Text style={{ color: t.accent, fontSize: 13, fontWeight: '600' }}>링크 보내기</Text>
                  </Pressable>
                </View>
              ) : null}
            </>
          )}
          {info.role === 'full' ? <Text style={[s.note, { color: t.ink3 }]}>편집·초대 권한으로 공유 설정을 바꾸고 있습니다.</Text> : null}
        </ScrollView>
      )}
    </KeyboardAvoidingView>
  );
}

function Person({ email, right }: { email: string; right: React.ReactNode }) {
  const t = useTheme();
  return (
    <View style={[s.person, { backgroundColor: t.panel, borderBottomColor: t.line }]}>
      <View style={[s.avatar, { backgroundColor: t.accent }]}><Text style={s.avatarText}>{email.slice(0, 1).toUpperCase()}</Text></View>
      <Text style={{ flex: 1, color: t.ink, fontSize: 15 }} numberOfLines={1}>{email}</Text>
      {right}
    </View>
  );
}

const s = StyleSheet.create({
  error: { padding: 20, fontSize: 15 },
  inviteBox: { marginHorizontal: 12, padding: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, gap: 10 },
  input: { height: 46, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, fontSize: 16 },
  inviteRow: { flexDirection: 'row', gap: 8 },
  permBtn: { flex: 1, height: 42, borderWidth: 1, borderRadius: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12 },
  inviteBtn: { height: 42, borderRadius: 21, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', gap: 6 },
  inviteText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  permInline: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingVertical: 6, paddingHorizontal: 4 },
  avatar: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  linkBox: { gap: 10, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  sendBtn: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, height: 34 },
  note: { fontSize: 12, lineHeight: 18, paddingHorizontal: 18, paddingTop: 14 },
});
