/**
 * 노트 기록 한 버전: 읽기 전용 미리보기와 '이 버전으로 되돌리기'.
 * 되돌리기는 지금 노트를 그 버전의 제목·본문으로 바꿔 평소처럼 저장한다(되돌리기 전 내용도 기록에 남는다).
 * 내 노트는 이 기기에 저장 → 동기화, 공유받은 노트는 공유 저장 API(USN 확인)로 바로 저장한다.
 */
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { RotateCcw } from 'lucide-react-native';
import type { Version } from '@core/history';
import { makePatch } from '@core/sharing';
import { EMPTY_DOC } from '@core/content';
import { authMessage, sync } from '../../lib/server';
import { historyApi, shareApi } from '../../lib/share';
import { get, updateNoteContent, updateNoteTitle } from '../../lib/store';
import { versionWhen } from '../../lib/format';
import { useTheme } from '../../lib/theme';
import { EditorView, type EditorHandle } from '../../editor/EditorView';
import { Empty, Header } from '../../ui/kit';
import { confirm, safe, toast } from '../../ui/dialogs';

export default function VersionScreen() {
  const { guid, owner, id, shared, editable } = useLocalSearchParams<{ guid: string; owner: string; id: string; shared?: string; editable?: string }>();
  const t = useTheme();
  const isShared = shared === '1';
  const [version, setVersion] = useState<Version | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const editor = useRef<EditorHandle>(null);
  // 내 노트: 휴지통에 있으면 되돌리지 않는다. 공유받은 노트: 편집 권한이 있을 때만
  const canRestore = isShared ? editable === '1' : !!get('note', guid)?.active;

  useEffect(() => {
    historyApi.get(owner, guid, Number(id)).then(setVersion, (e) => setError(authMessage(e)));
  }, [owner, guid, id]);

  useEffect(() => {
    if (ready && version) editor.current?.post({ type: 'load', content: version.content ?? EMPTY_DOC, editable: false, theme: t.scheme, placeholder: '' });
  }, [ready, version, t.scheme]);

  const restore = async () => {
    if (!version) return;
    const ok = await confirm({
      title: '이 버전으로 되돌리기',
      message: `${versionWhen(version.updated ?? version.savedAt)} 버전으로 바꿉니다. 지금 내용은 노트 기록에 남아 다시 되돌릴 수 있습니다.`,
      ok: '되돌리기',
    });
    if (!ok) return;
    const content = version.content ?? EMPTY_DOC;
    setBusy(true);
    if (!isShared) {
      // 다른 기기에서 고친 것을 먼저 받아야 되돌린 내용이 충돌 사본으로 갈라지지 않는다
      await sync.syncNow().catch(() => undefined);
      setBusy(false);
      if (safe(() => { updateNoteTitle(guid, version.title); updateNoteContent(guid, content); return true; })) done();
      return;
    }
    try {
      // 다른 사람이 그사이 고쳤으면 최신 USN으로 한 번 더
      for (let i = 0; i < 2; i++) {
        const cur = await shareApi.get(owner, guid);
        const r = await shareApi.save(owner, guid, makePatch({ title: version.title, content }), cur.note.usn);
        if (r.ok) return done();
      }
      toast('다른 사람이 계속 고치고 있어 되돌리지 못했습니다. 잠시 뒤 다시 시도하세요.');
    } catch (e) {
      toast(authMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const done = () => {
    toast('이전 버전으로 되돌렸습니다.');
    // 기록 목록과 이 화면을 닫고 노트로 (노트 화면이 스택에 없으면 이 화면을 노트로 바꾼다)
    if (isShared) router.dismissTo({ pathname: '/shared/note', params: { owner, guid } });
    else router.dismissTo({ pathname: '/note/[guid]', params: { guid } });
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.editor }}>
      <Header back title={version ? versionWhen(version.updated ?? version.savedAt) : '이전 버전'} sub="미리보기 · 고칠 수 없습니다" />
      {error ? (
        <Empty title="버전을 불러오지 못했습니다" body={error} />
      ) : (
        <>
          {!version ? <ActivityIndicator style={{ marginTop: 40 }} color={t.accent} /> : <Text style={[s.title, { color: t.ink }]}>{version.title || '제목 없음'}</Text>}
          <EditorView ref={editor} background={t.editor} files={isShared ? { kind: 'shared', owner, guid } : undefined} onReady={() => setReady(true)} onError={(m) => toast(m)} />
          {canRestore ? (
            <View style={[s.bar, { borderTopColor: t.line, backgroundColor: t.panel }]}>
              <Pressable
                onPress={() => void restore()}
                disabled={!version || busy}
                style={({ pressed }) => [s.btn, { backgroundColor: t.primary, opacity: !version || busy ? 0.5 : pressed ? 0.85 : 1 }]}
                accessibilityRole="button"
                accessibilityLabel="이 버전으로 되돌리기"
              >
                {busy ? <ActivityIndicator color="#fff" /> : <RotateCcw size={16} color="#fff" />}
                <Text style={s.btnText}>이 버전으로 되돌리기</Text>
              </Pressable>
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  title: { fontSize: 24, lineHeight: 32, fontWeight: '700', paddingHorizontal: 18, paddingTop: 12 },
  bar: { padding: 12, paddingBottom: 28, borderTopWidth: StyleSheet.hairlineWidth },
  btn: { height: 48, borderRadius: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  btnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
