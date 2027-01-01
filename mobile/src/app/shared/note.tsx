/**
 * 공유받은 노트 (휴대폰): 서버에서 읽고, 편집 권한이 있으면 고친 것을 0.8초 뒤 USN을 붙여 저장한다(웹 RemoteNoteEditor와 같은 규칙).
 * 다른 사람이 먼저 고쳤으면 서버본으로 바꾸고 알려 준다. 고치는 중이 아니면 1분마다·화면으로 돌아올 때 서버본을 다시 읽는다.
 */
import { KAV_BEHAVIOR } from '../../lib/keyboard';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, KeyboardAvoidingView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { MoreHorizontal, Redo2, Undo2 } from 'lucide-react-native';
import { canEdit, makePatch, PERSON_LABEL, type PersonPermission, type Role, type SharedNoteView } from '@core/sharing';
import type { FileScope } from '@core/fileApi';
import { authMessage, uploadFileNow } from '../../lib/server';
import { shareApi } from '../../lib/share';
import { pickFiles, pickImages } from '../../lib/pick';
import { relDate } from '../../lib/format';
import { useTheme } from '../../lib/theme';
import { EditorView, type EditorHandle } from '../../editor/EditorView';
import type { ActiveState, InsertNode } from '../../editor/protocol';
import { Empty, Header, IconBtn } from '../../ui/kit';
import { Toolbar, type ToolAction } from '../../ui/Toolbar';
import { prompt, sheet, toast } from '../../ui/dialogs';
import { useAiStatus } from '../../lib/ai';
import { requestSnapshot } from '../../editor/bridge';
import type { Snapshot } from '../../editor/protocol';
import { AiEditSheet } from '../../ui/AiEdit';
import { editorFinder, moreSheet, notifyMention, tableSheet } from '../../lib/mentions';

const SAVE_DELAY = 800;
const REFRESH = 60_000;
type Status = 'saved' | 'saving' | 'error';

export default function SharedNoteScreen() {
  const { owner, guid, fresh } = useLocalSearchParams<{ owner: string; guid: string; fresh?: string }>();
  const t = useTheme();
  const [note, setNote] = useState<SharedNoteView | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [ownerEmail, setOwnerEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const ai = useAiStatus();
  const [aiSnap, setAiSnap] = useState<Snapshot | null>(null);
  const [status, setStatus] = useState<Status>('saved');
  const [ready, setReady] = useState(false);
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState<ActiveState | null>(null);
  const editor = useRef<EditorHandle>(null);
  const usn = useRef(0);
  const pending = useRef<{ title?: string; content?: unknown }>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(false);
  const failed = useRef(false);
  const loaded = useRef(false);
  const scope: FileScope = { kind: 'shared', owner, guid };
  const editable = !!role && canEdit(role) && !!note?.active;

  const show = (n: SharedNoteView, canWrite: boolean) => {
    usn.current = n.usn;
    setNote(n);
    setTitle(n.title);
    editor.current?.post({ type: 'load', content: n.content, editable: canWrite && n.active, theme: t.scheme, placeholder: canWrite ? '내용을 입력하세요' : '' });
  };

  const load = useCallback(async () => {
    try {
      const r = await shareApi.get(owner, guid);
      setRole(r.permission);
      setOwnerEmail(r.ownerEmail);
      setError(null);
      if (!loaded.current || r.note.usn !== usn.current) {
        usn.current = r.note.usn;
        setNote(r.note);
        setTitle(r.note.title);
      }
      return r;
    } catch (e) {
      setError(authMessage(e));
      return null;
    }
  }, [owner, guid]);

  useEffect(() => {
    void load();
  }, [load]);

  // 편집기가 준비되고 노트를 처음 받았을 때 한 번 넣는다
  useEffect(() => {
    if (!ready || !note || !role || loaded.current) return;
    loaded.current = true;
    show(note, canEdit(role));
  }, [ready, note, role]);

  const flush = async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (busy.current) {
      timer.current = setTimeout(() => void flush(), 200);
      return;
    }
    const change = pending.current;
    if (change.title === undefined && change.content === undefined) return;
    pending.current = {};
    busy.current = true;
    try {
      const r = await shareApi.save(owner, guid, makePatch(change), usn.current);
      failed.current = false;
      if (r.ok) {
        usn.current = r.usn;
        setStatus(Object.keys(pending.current).length ? 'saving' : 'saved');
      } else {
        show(r.note, true);
        setStatus('saved');
        toast('다른 사람이 먼저 고쳐서 최신 내용으로 바꿨습니다. 내 변경은 적용되지 않았습니다.');
      }
    } catch (e) {
      pending.current = { ...change, ...pending.current };
      setStatus('error');
      const code = (e as { status?: number }).status;
      // 권한이 없어졌거나 노트가 사라졌으면 다시 시도하지 않는다
      if (code !== 403 && code !== 404) timer.current = setTimeout(() => void flush(), 5000);
      if (!failed.current) toast(`저장하지 못했습니다: ${authMessage(e)}`);
      failed.current = true;
    } finally {
      busy.current = false;
    }
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;

  const schedule = (change: { title?: string; content?: unknown }) => {
    pending.current = { ...pending.current, ...change };
    setStatus('saving');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flushRef.current(), SAVE_DELAY);
  };

  // 떠날 때 저장
  useEffect(() => () => void flushRef.current(), []);

  // 다른 사람이 고친 내용 받아 오기: 화면으로 돌아올 때, 앱으로 돌아올 때, 1분마다 (고치는 중이 아니면)
  const pull = async () => {
    if (!loaded.current || busy.current || Object.keys(pending.current).length || focused) return;
    const before = usn.current;
    const r = await load();
    if (r && r.note.usn !== before) show(r.note, canEdit(r.permission));
  };
  const pullRef = useRef(pull);
  pullRef.current = pull;
  useFocusEffect(useCallback(() => void pullRef.current(), []));
  useEffect(() => {
    const iv = setInterval(() => AppState.currentState === 'active' && void pullRef.current(), REFRESH);
    const sub = AppState.addEventListener('change', (st) => st === 'active' && void pullRef.current());
    return () => {
      clearInterval(iv);
      sub.remove();
    };
  }, []);

  if (error && !note) {
    return (
      <View style={{ flex: 1, backgroundColor: t.editor }}>
        <Header back title="" />
        <Empty title="노트를 열 수 없습니다" body={error} />
      </View>
    );
  }

  // 공유받은 노트에 넣는 사진·파일은 노트 주인의 서버 공간에 바로 올린다
  const insert = async (fn: () => Promise<InsertNode[]>) => {
    try {
      const nodes = await fn();
      for (const n of nodes) if ('hash' in n.attrs) await uploadFileNow(n.attrs.hash, scope);
      if (nodes.length) editor.current?.post({ type: 'insert', nodes });
    } catch (e) {
      toast(authMessage(e));
    }
  };
  const onAction = async (a: ToolAction) => {
    if (a === 'image') return insert(() => pickImages(false));
    if (a === 'camera') return insert(() => pickImages(true));
    if (a === 'file') return insert(pickFiles);
    if (a === 'link') {
      if (active?.link) return editor.current?.post({ type: 'link', href: null });
      const url = await prompt({ title: '링크 넣기', message: '글자를 고른 뒤 주소를 넣으세요.', placeholder: 'https://', ok: '넣기' });
      if (!url?.trim()) return;
      return editor.current?.post({ type: 'link', href: /^(https?:|mailto:|tel:)/i.test(url.trim()) ? url.trim() : `https://${url.trim()}` });
    }
    if (a === 'ai') {
      try { setAiSnap(await requestSnapshot((m) => editor.current?.post(m))); } catch (e) { toast(e instanceof Error ? e.message : String(e)); }
      return;
    }
    if (a === 'more') return void moreSheet((m) => editor.current?.post(m), (x) => void onAction(x), false);
    if (a === 'table' && active?.table) return void tableSheet((m) => editor.current?.post(m));
    editor.current?.post({ type: 'command', name: a });
  };

  const menu = () =>
    sheet(
      [
        { label: '댓글', onPress: () => router.push({ pathname: '/comments/[guid]', params: { guid, owner, title } }) },
        { label: '노트 기록', onPress: async () => { await flush(); router.push({ pathname: '/history/[guid]', params: { guid, owner, shared: '1', editable: editable ? '1' : '' } }); } },
        ...(role === 'full' || role === 'owner' ? [{ label: '공유', onPress: () => router.push({ pathname: '/share/[guid]', params: { guid, owner, kind: 'note', title } }) }] : []),
        { label: '새로 고침', onPress: () => void pull() },
      ],
      title || '제목 없음',
    );

  const statusText = !note ? '' : !editable ? `보기 전용 · ${ownerEmail}` : status === 'saving' ? '저장 중…' : status === 'error' ? '저장 실패 · 다시 시도합니다' : `${relDate(note.updated)} 수정${note.lastEditedBy ? ` · ${note.lastEditedBy}` : ''}`;

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.editor }} behavior={KAV_BEHAVIOR}>
      <Header
        back
        left={
          editable ? (
            <>
              <IconBtn label="실행 취소" disabled={!active?.canUndo} onPress={() => editor.current?.post({ type: 'command', name: 'undo' })}><Undo2 size={20} color={t.ink2} /></IconBtn>
              <IconBtn label="다시 실행" disabled={!active?.canRedo} onPress={() => editor.current?.post({ type: 'command', name: 'redo' })}><Redo2 size={20} color={t.ink2} /></IconBtn>
            </>
          ) : null
        }
        title={<Text style={{ color: t.ink3, fontSize: 12 }} numberOfLines={1} accessibilityRole="text">{statusText}</Text>}
        right={note ? <IconBtn label="노트 메뉴" onPress={menu}><MoreHorizontal size={22} color={t.ink2} /></IconBtn> : null}
      />
      {note && role ? (
        <View style={[s.banner, { backgroundColor: t.surface }]}>
          <Text style={{ color: t.ink2, fontSize: 12 }} numberOfLines={1}>
            {ownerEmail} 님이 공유 · {role === 'owner' ? '소유자' : PERSON_LABEL[role as PersonPermission]}
          </Text>
        </View>
      ) : null}
      {!note ? <ActivityIndicator style={{ marginTop: 40 }} color={t.accent} /> : null}
      <TextInput
        value={title}
        onChangeText={(v) => {
          setTitle(v);
          schedule({ title: v });
        }}
        editable={editable}
        placeholder="제목"
        placeholderTextColor={t.ink3}
        style={[s.title, { color: t.ink }, !note && { height: 0, padding: 0 }]}
        multiline
        scrollEnabled={false}
        blurOnSubmit
        autoFocus={fresh === '1'}
        onSubmitEditing={() => editor.current?.post({ type: 'command', name: 'focusEnd' })}
        maxLength={255}
        accessibilityLabel="노트 제목"
      />
      <EditorView
        ref={editor}
        background={t.editor}
        files={scope}
        onReady={() => setReady(true)}
        onChange={(content) => schedule({ content })}
        onState={setActive}
        onFocus={setFocused}
        onError={(m) => toast(m)}
        onFind={editorFinder(guid, owner)}
        onOpenNote={() => toast('다른 사람의 노트로 가는 링크라 열 수 없습니다.')}
        onMention={(email, label) => notifyMention(guid, email, label, owner)}
      />
      {focused && editable ? <Toolbar active={active} onAction={onAction} ai={!!ai?.enabled} /> : null}
      <AiEditSheet
        snap={aiSnap}
        usage={ai?.dailyLimit ? `오늘 ${ai.usedToday}/${ai.dailyLimit}` : undefined}
        onClose={() => setAiSnap(null)}
        onApply={(how, html) => aiSnap && editor.current?.post({ type: 'apply', how, html, from: aiSnap.from, to: aiSnap.to })}
        onTitle={(v) => { setTitle(v); schedule({ title: v }); }}
      />
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  banner: { paddingHorizontal: 18, paddingVertical: 6 },
  title: { fontSize: 26, lineHeight: 34, fontWeight: '700', paddingHorizontal: 18, paddingTop: 10, paddingBottom: 4 },
});
