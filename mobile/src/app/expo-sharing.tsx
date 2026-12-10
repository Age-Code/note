/**
 * 휴대폰 공유 메뉴 → note. 다른 앱에서 '공유 → note'를 누르면 이 화면(note://expo-sharing)으로 열린다.
 * - 주소: 숨긴 WebView로 페이지를 열어 웹 클리퍼처럼 본문(못 뽑으면 북마크)을 저장
 * - 글·사진·파일: 그대로 새 노트
 * 저장은 기본 노트북에 하고, 만든 노트를 연다(노트북·태그는 거기서 바꾼다).
 */
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { planShare, type SharePlan } from '@core/shareIn';
import type { Note } from '@core/types';
import { getMode } from '../lib/server';
import { saveClip, saveShared } from '../lib/shareIn';
import { useTheme } from '../lib/theme';
import { PageClipper, type PageResult } from '../share/PageClipper';
import { useSharedItems } from '../share/incoming';
import { Logo } from '../ui/kit';
import { Button } from '../ui/form';
import { toast } from '../ui/dialogs';

type Phase = { kind: 'wait' } | { kind: 'clip'; url: string; comment: string } | { kind: 'save' } | { kind: 'error'; message: string } | { kind: 'setup' };

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function openSaved(note: Note) {
  // 공유로 앱이 처음 켜졌으면 뒤로 갈 곳(홈)을 먼저 깐다
  if (router.canGoBack()) router.replace({ pathname: '/note/[guid]', params: { guid: note.guid } });
  else {
    router.replace('/');
    router.push({ pathname: '/note/[guid]', params: { guid: note.guid } });
  }
}

export default function ShareInto() {
  const t = useTheme();
  const { items, clear } = useSharedItems();
  const [phase, setPhase] = useState<Phase>({ kind: 'wait' });
  const started = useRef(false);

  const finish = (note: Note, msg: string) => {
    clear();
    toast(msg);
    openSaved(note);
  };
  const fail = (e: unknown) => setPhase({ kind: 'error', message: errText(e) });

  useEffect(() => {
    if (items === null || started.current) return;
    started.current = true;
    if (!getMode()) return setPhase({ kind: 'setup' });
    const plan: SharePlan = planShare(items);
    if (plan.kind === 'empty') return setPhase({ kind: 'error', message: '받은 내용이 없습니다. 글·주소·사진·파일을 공유해 보세요.' });
    if (plan.kind === 'clip') return setPhase({ kind: 'clip', url: plan.url, comment: plan.comment });
    setPhase({ kind: 'save' });
    saveShared(plan)
      .then(({ note, skipped }) => finish(note, skipped.length ? `노트에 저장했습니다 (${skipped.length}개는 읽지 못함)` : '노트에 저장했습니다'))
      .catch(fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  const onPage = (page: PageResult | null, pageTitle: string) => {
    if (phase.kind !== 'clip') return;
    const { url, comment } = phase;
    setPhase({ kind: 'save' });
    saveClip({ url, comment, page, pageTitle })
      .then((note) => finish(note, page ? '웹 페이지를 노트에 저장했습니다' : '본문을 가져오지 못해 북마크로 저장했습니다'))
      .catch(fail);
  };

  const label =
    phase.kind === 'clip' ? '페이지 본문을 가져오는 중…' : phase.kind === 'save' ? '노트에 저장하는 중…' : phase.kind === 'wait' ? '공유받은 내용을 읽는 중…' : '';

  return (
    <View style={[s.wrap, { backgroundColor: t.app }]}>
      <Logo size={56} />
      {phase.kind === 'error' || phase.kind === 'setup' ? (
        <>
          <Text style={[s.msg, { color: t.ink }]} accessibilityRole="alert">
            {phase.kind === 'setup' ? '먼저 note를 시작하세요. 서버에 연결하거나 이 기기에서만 쓰기를 고른 뒤 다시 공유하면 저장됩니다.' : `저장하지 못했습니다. ${phase.message}`}
          </Text>
          <View style={s.btn}>
            <Button
              title={phase.kind === 'setup' ? '시작하기' : '닫기'}
              onPress={() => {
                clear();
                router.replace(phase.kind === 'setup' ? '/welcome' : '/');
              }}
            />
          </View>
        </>
      ) : (
        <>
          <ActivityIndicator color={t.primary} />
          <Text style={[s.msg, { color: t.ink2 }]}>{label}</Text>
        </>
      )}
      {phase.kind === 'clip' ? <PageClipper url={phase.url} onDone={onPage} /> : null}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, padding: 32 },
  btn: { alignSelf: 'stretch' },
  msg: { fontSize: 15, lineHeight: 22, textAlign: 'center' },
});
