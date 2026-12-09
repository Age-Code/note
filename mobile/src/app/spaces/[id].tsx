/** 스페이스 자세히 (휴대폰): 설명·고정 노트·노트북·최근 노트·멤버. 내 노트·노트북은 기기에서, 남의 것은 서버에서 연다. */
import { useCallback, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Book, Boxes, FileText, MoreHorizontal, Pin, UserRound } from 'lucide-react-native';
import { canEditSpace, canManageSpace, SPACE_ROLE_LABEL, type SpaceDetail, type SpaceNoteItem } from '@core/spaces';
import type { PersonPermission } from '@core/sharing';
import { authMessage, getSession, sync } from '../../lib/server';
import { spacesApi } from '../../lib/share';
import { all } from '../../lib/store';
import { relDate } from '../../lib/format';
import { useTheme } from '../../lib/theme';
import { confirm, prompt, sheet, toast } from '../../ui/dialogs';
import { Empty, Header, IconBtn, ListRow, Section } from '../../ui/kit';

const ROLE_ITEMS: { role: PersonPermission; label: string }[] = [
  { role: 'read', label: '보기 — 노트를 볼 수만 있음' },
  { role: 'modify', label: '편집 — 노트 쓰기·고치기, 노트북 넣기' },
  { role: 'full', label: '관리 — 편집 + 멤버 초대' },
];

export default function SpaceScreen() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const me = getSession()?.user;
  const [d, setD] = useState<SpaceDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => {
    try {
      setD(await spacesApi.get(id));
      setError(null);
    } catch (e) {
      setError(authMessage(e));
    }
  }, [id]);
  useFocusEffect(useCallback(() => void load(), [load]));

  const run = async (f: () => Promise<unknown>) => {
    try { await f(); await load(); } catch (e) { toast(authMessage(e)); }
  };

  if (error) return <View style={{ flex: 1, backgroundColor: t.app }}><Header back title="스페이스" /><Empty icon={<Boxes size={40} color={t.ink3} />} title="열 수 없습니다" body={error} /></View>;
  if (!d) return <View style={{ flex: 1, backgroundColor: t.app }}><Header back title="스페이스" /><ActivityIndicator style={{ marginTop: 40 }} color={t.accent} /></View>;

  const manage = canManageSpace(d.role);
  const edit = canEditSpace(d.role);
  const mine = (owner: string) => owner === me?.id;
  const openNote = (n: { owner: string; guid: string }) =>
    mine(n.owner) ? router.push({ pathname: '/note/[guid]', params: { guid: n.guid } }) : router.push({ pathname: '/shared/note', params: { owner: n.owner, guid: n.guid } });
  const pinned = new Set(d.pins.map((p) => `${p.owner}/${p.guid}`));

  const noteMenu = (n: SpaceNoteItem) => {
    if (!edit) return;
    const isPinned = pinned.has(`${n.owner}/${n.guid}`);
    void sheet([{ label: isPinned ? '고정 풀기' : '스페이스 맨 위에 고정', onPress: () => void run(() => (isPinned ? spacesApi.unpin(id, n.owner, n.guid) : spacesApi.pin(id, n.owner, n.guid))) }], n.title || '제목 없음');
  };

  const more = () => {
    const items = [
      ...(manage ? [
        { label: '이름 바꾸기', onPress: async () => { const v = await prompt({ title: '스페이스 이름', value: d.name }); if (v != null) void run(() => spacesApi.update(id, { name: v })); } },
        { label: '설명 고치기', onPress: async () => { const v = await prompt({ title: '스페이스 설명', value: d.description }); if (v != null) void run(() => spacesApi.update(id, { description: v })); } },
        { label: '사람 초대', onPress: invite },
      ] : []),
      ...(edit ? [{ label: '내 노트북 넣기', onPress: addNotebook }] : []),
      d.role === 'owner'
        ? { label: '스페이스 삭제', danger: true, onPress: async () => { if (await confirm({ title: '스페이스 삭제', message: '노트북과 노트는 각 주인에게 그대로 남습니다.', ok: '삭제', danger: true })) { try { await spacesApi.remove(id); router.back(); } catch (e) { toast(authMessage(e)); } } } }
        : { label: '스페이스에서 나가기', danger: true, onPress: async () => { if (await confirm({ title: '스페이스에서 나가기', message: '다시 들어오려면 초대를 받아야 합니다.', ok: '나가기', danger: true })) { try { await spacesApi.removeMember(id, me?.email ?? ''); router.back(); } catch (e) { toast(authMessage(e)); } } } },
    ];
    void sheet(items, d.name);
  };
  const invite = async () => {
    const email = await prompt({ title: '스페이스에 초대', placeholder: '이메일 주소', ok: '다음' });
    if (!email) return;
    void sheet(ROLE_ITEMS.map((r) => ({ label: r.label, onPress: () => void run(() => spacesApi.setMember(id, email.trim(), r.role)) })), '권한');
  };
  const addNotebook = async () => {
    await sync.syncNow();
    const have = new Set(d.notebooks.filter((b) => mine(b.owner)).map((b) => b.guid));
    const nbs = all('notebook').filter((n) => !have.has(n.guid) && n.usn > 0);
    if (!nbs.length) return toast('넣을 노트북이 없습니다. (서버에 올라간 노트북만 넣을 수 있습니다)');
    void sheet(nbs.map((n) => ({ label: n.name, onPress: () => void run(() => spacesApi.addNotebook(id, me!.id, n.guid)) })), '스페이스에 넣을 노트북');
  };
  const memberMenu = (m: SpaceDetail['members'][number]) => {
    if (!manage || m.role === 'owner') return;
    void sheet([
      ...ROLE_ITEMS.map((r) => ({ label: r.label, selected: r.role === m.role, onPress: () => void run(() => spacesApi.setMember(id, m.email, r.role)) })),
      { label: '내보내기', danger: true, onPress: () => void run(() => spacesApi.removeMember(id, m.email)) },
    ], m.email);
  };

  const noteRow = (n: SpaceNoteItem, icon = <FileText size={18} color={t.accent} />) => (
    <ListRow key={`${n.owner}/${n.guid}`} icon={icon} label={n.title || '제목 없음'} detail={[n.notebook, relDate(n.updated)].filter(Boolean).join(' · ')} onPress={() => openNote(n)} onLongPress={() => noteMenu(n)} />
  );

  return (
    <View style={{ flex: 1, backgroundColor: t.app }}>
      <Header back title={d.name} sub={`${d.ownerEmail} · 내 권한 ${SPACE_ROLE_LABEL[d.role]}`} right={<IconBtn label="스페이스 메뉴" onPress={more}><MoreHorizontal size={22} color={t.ink2} /></IconBtn>} />
      <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />} contentContainerStyle={{ paddingBottom: 40 }}>
        {d.description ? <Text style={{ color: t.ink2, fontSize: 14, lineHeight: 20, padding: 16 }}>{d.description}</Text> : null}
        {d.pins.length ? <Section title="고정 노트" /> : null}
        {d.pins.map((p) => noteRow(p, <Pin size={18} color={t.primary} />))}
        <Section title={`노트북 ${d.notebooks.length}`} />
        {d.notebooks.length === 0 ? <Text style={{ color: t.ink3, fontSize: 13, padding: 16 }}>아직 노트북이 없습니다. 메뉴의 '내 노트북 넣기'로 넣으면 멤버 모두가 봅니다.</Text> : null}
        {d.notebooks.map((b) => (
          <ListRow
            key={`${b.owner}/${b.guid}`}
            icon={<Book size={18} color={t.accent} />}
            label={b.name || '이름 없는 노트북'}
            detail={`${b.mine ? '내 노트북' : b.ownerEmail} · ${b.notes}`}
            onPress={() => (b.mine ? router.push({ pathname: '/notebook/[guid]', params: { guid: b.guid } }) : router.push({ pathname: '/shared/notebook', params: { owner: b.owner, guid: b.guid } }))}
            onLongPress={manage || b.mine ? () => void sheet([{ label: '스페이스에서 빼기', danger: true, onPress: () => void run(() => spacesApi.removeNotebook(id, b.owner, b.guid)) }], b.name) : undefined}
          />
        ))}
        {d.recent.length ? <Section title="최근 노트" /> : null}
        {d.recent.slice(0, 15).map((n) => noteRow(n))}
        <Section title={`멤버 ${d.members.length}`} />
        {d.members.map((m) => (
          <ListRow key={m.email} icon={<UserRound size={18} color={t.ink2} />} label={m.email + (m.email === me?.email ? ' (나)' : '')} detail={SPACE_ROLE_LABEL[m.role]} onPress={manage && m.role !== 'owner' ? () => memberMenu(m) : undefined} />
        ))}
      </ScrollView>
    </View>
  );
}
