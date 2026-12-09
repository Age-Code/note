/**
 * 휴대폰 AI 편집 (6단계, 웹 src/ui/ai/AiEditPanel.tsx와 같은 메뉴).
 * 편집기에서 고른 글(없으면 노트 전체)을 서버 /api/ai/edit로 보내고, 결과를 미리 본 뒤 바꾸기·아래에 넣기·제목으로 쓰기.
 * 모델 호출과 키는 서버에만 있다. 서버에 키가 없으면 메뉴가 나오지 않는다.
 */
import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { Sparkles, X } from 'lucide-react-native';
import { AI_EDIT_GROUPS, AI_LABEL, htmlHashes, type AiAction } from '@core/ai';
import { aiApi, refreshAi } from '../lib/ai';
import { authMessage } from '../lib/server';
import { useTheme } from '../lib/theme';
import type { AiApply, Snapshot } from '../editor/protocol';
import { prompt } from './dialogs';

/** 결과 HTML → 미리보기 글 (문단·목록은 줄바꿈) */
export function htmlText(html: string): string {
  return html
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/(p|h[1-6]|li|blockquote|pre|tr)>|<br\s*\/?>/gi, '\n')
    .replace(/<\/t[dh]>/gi, '  ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

interface Result {
  action: AiAction;
  html?: string;
  text?: string;
}

export function AiEditSheet({
  snap, onClose, onApply, onTitle, usage,
}: {
  /** 연 때의 편집기 상태 (null이면 닫힘) */
  snap: Snapshot | null;
  onClose(): void;
  onApply(how: AiApply, html: string): void;
  onTitle(title: string): void;
  usage?: string;
}) {
  const t = useTheme();
  const [busy, setBusy] = useState<AiAction | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hasSel = !!snap?.selection;

  const close = () => {
    setBusy(null);
    setResult(null);
    setError(null);
    onClose();
  };

  const run = async (action: AiAction, instruction?: string) => {
    if (!snap) return;
    setBusy(action);
    setError(null);
    setResult(null);
    // 고른 글이 없으면 노트 전체를 대상으로 (이어 쓰기·제목·정리는 원래 노트 전체)
    const html = action === 'cleanup' || action === 'title' ? '' : snap.selection || (action === 'continue' || action === 'meeting' ? '' : snap.whole);
    try {
      const r = await aiApi.edit(action, { html, context: snap.whole, instruction });
      if (action === 'cleanup' && r.html) {
        const lost = [...htmlHashes(snap.whole)].filter((h) => !htmlHashes(r.html!).has(h));
        if (lost.length) throw new Error('AI가 정리하면서 첨부를 빠뜨려 결과를 버렸습니다. 다시 시도하세요.');
      }
      setResult({ action, ...r });
    } catch (e) {
      setError(authMessage(e));
    } finally {
      setBusy(null);
      void refreshAi(true);
    }
  };

  const custom = async () => {
    const v = await prompt({ title: '직접 시키기', message: hasSel ? '고른 글에 시킬 일을 적으세요.' : '노트에 시킬 일을 적으세요.', placeholder: '예: 표로 바꿔 줘', ok: '보내기' });
    if (v?.trim()) void run('custom', v.trim());
  };

  const apply = (how: AiApply) => {
    if (result?.html) onApply(how, result.html);
    close();
  };

  const item = (label: string, onPress: () => void) => (
    <Pressable key={label} onPress={onPress} style={({ pressed }) => [s.item, pressed && { backgroundColor: t.surface }]} accessibilityRole="button">
      <Text style={{ color: t.ink, fontSize: 16 }}>{label}</Text>
    </Pressable>
  );
  const btn = (label: string, onPress: () => void, primary = false) => (
    <Pressable key={label} onPress={onPress} style={[s.btn, primary ? { backgroundColor: t.primary } : { borderColor: t.line, borderWidth: 1 }]} accessibilityRole="button">
      <Text style={{ color: primary ? t.onPrimary : t.ink, fontWeight: '600', fontSize: 14 }}>{label}</Text>
    </Pressable>
  );

  return (
    <Modal visible={!!snap} transparent animationType="slide" onRequestClose={close}>
      <Pressable style={s.backdrop} onPress={close} accessibilityLabel="AI 편집 닫기" />
      <View style={[s.sheet, { backgroundColor: t.panel }]} accessibilityLabel="AI 편집">
        <View style={[s.head, { borderBottomColor: t.line }]}>
          <Sparkles size={18} color={t.primary} />
          <Text style={[s.title, { color: t.ink }]}>AI 편집</Text>
          <Text style={{ color: t.ink3, fontSize: 12 }}>{hasSel ? '고른 글' : '노트 전체'}{usage ? ` · ${usage}` : ''}</Text>
          <Pressable onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel="닫기"><X size={20} color={t.ink2} /></Pressable>
        </View>
        <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
          {busy ? (
            <View style={s.busy}>
              <ActivityIndicator color={t.accent} />
              <Text style={{ color: t.ink2 }}>AI가 {AI_LABEL[busy]} 중입니다…</Text>
            </View>
          ) : result ? (
            <View style={{ padding: 16, gap: 12 }}>
              <Text style={{ color: t.ink3, fontSize: 12, fontWeight: '600' }}>{AI_LABEL[result.action]} 결과</Text>
              <Text selectable style={[s.result, { color: t.ink, backgroundColor: t.surface }]} accessibilityLabel="AI 결과">
                {result.text ?? htmlText(result.html ?? '')}
              </Text>
              <View style={s.btns}>
                {result.text != null
                  ? btn('제목으로 쓰기', () => { onTitle(result.text!); close(); }, true)
                  : result.action === 'cleanup'
                    ? btn('노트를 이 내용으로 바꾸기', () => apply('all'), true)
                    : hasSel
                      ? [btn('고른 글 바꾸기', () => apply('replace'), true), btn('아래에 넣기', () => apply('below'))]
                      : btn(result.action === 'continue' ? '끝에 넣기' : '노트 끝에 넣기', () => apply('end'), true)}
                {btn('보내기·복사', () => void Share.share({ message: result.text ?? htmlText(result.html ?? '') }))}
                {btn('다시', () => void run(result.action))}
              </View>
              {result.action === 'cleanup' ? <Text style={{ color: t.ink3, fontSize: 12 }}>바꾼 뒤에도 실행 취소나 노트 기록으로 되돌릴 수 있습니다.</Text> : null}
            </View>
          ) : (
            <View>
              {error ? <Text style={[s.error, { color: t.danger, backgroundColor: t.surface }]} accessibilityRole="alert">{error}</Text> : null}
              {hasSel ? (
                AI_EDIT_GROUPS.map((g) => (
                  <View key={g.title}>
                    <Text style={[s.group, { color: t.ink3 }]}>{g.title}</Text>
                    {g.items.map((i) => item(i.label, () => void run(i.action)))}
                  </View>
                ))
              ) : (
                <View>
                  <Text style={[s.group, { color: t.ink3 }]}>노트 전체</Text>
                  {(['cleanup', 'summary', 'meeting', 'actions', 'continue', 'title'] as AiAction[]).map((a) => item(AI_LABEL[a], () => void run(a)))}
                  <Text style={{ color: t.ink3, fontSize: 12, paddingHorizontal: 18, paddingTop: 6 }}>글을 길게 눌러 고른 뒤 ✨를 누르면 요약·다듬기·번역 같은 메뉴가 나옵니다.</Text>
                </View>
              )}
              <Text style={[s.group, { color: t.ink3 }]}>직접</Text>
              {item('직접 시키기…', () => void custom())}
            </View>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: { maxHeight: '75%', borderTopLeftRadius: 16, borderTopRightRadius: 16, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { flex: 1, fontSize: 16, fontWeight: '700' },
  busy: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 24 },
  result: { borderRadius: 10, padding: 12, fontSize: 15, lineHeight: 22 },
  btns: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  btn: { borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8 },
  group: { fontSize: 12, fontWeight: '600', paddingHorizontal: 18, paddingTop: 14, paddingBottom: 4 },
  item: { paddingHorizontal: 18, paddingVertical: 11 },
  error: { margin: 16, marginBottom: 0, borderRadius: 8, padding: 10, fontSize: 13 },
});
