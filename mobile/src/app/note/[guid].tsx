/**
 * 노트 화면 (명세 ⑤ 7-3): 상단 바(‹ 뒤로 · 실행 취소 · 다시 실행 … ···), 경로 줄(노트북 · 태그),
 * 큰 제목, 본문(웹과 같은 Tiptap 편집기), 키보드 위 서식 툴바.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Bell, Book, CheckCircle2, ChevronRight, MoreHorizontal, Plus, Redo2, Undo2, X } from 'lucide-react-native';
import { dateLabel, quickTimes, timeLabel, toDateInput, toTimeInput } from '@core/tasks';
import { remindersChanged } from '../../lib/notify';
import { newEventScreen, newTaskScreen, openTask } from '../../ui/planner';
import { toMarkdown } from '@core/markdown';
import {
  addTagToNote, all, clearNoteReminder, createTask, setTaskDone, discardIfEmpty, setNoteReminder, setNoteReminderDone, duplicateNote, get, isShortcut, moveNote, removeTagFromNote, toggleShortcut, trashNote,
  updateNoteContent, updateNoteTitle, useVersion,
} from '../../lib/store';
import { pickFiles, pickImages } from '../../lib/pick';
import { relDate } from '../../lib/format';
import { useTheme } from '../../lib/theme';
import { EditorView, type EditorHandle } from '../../editor/EditorView';
import type { ActiveState, InsertNode } from '../../editor/protocol';
import { editorFinder, moreSheet, notifyMention } from '../../lib/mentions';
import { exportPdf, printNote } from '../../lib/print';
import { Empty, Header, IconBtn, tagChipColor } from '../../ui/kit';
import { Toolbar, type ToolAction } from '../../ui/Toolbar';
import { prompt, safe, sheet, toast } from '../../ui/dialogs';
import { openShare } from '../../ui/menus';
import { ensureUploaded, myId, online, sendByMail } from '../../lib/share';
import { useAiStatus } from '../../lib/ai';
import { requestSnapshot } from '../../editor/bridge';
import type { Snapshot } from '../../editor/protocol';
import { AiEditSheet } from '../../ui/AiEdit';

export default function NoteScreen() {
  const { guid, fresh } = useLocalSearchParams<{ guid: string; fresh?: string }>();
  const version = useVersion();
  const t = useTheme();
  const note = get('note', guid);
  const editor = useRef<EditorHandle>(null);
  const [ready, setReady] = useState(false);
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState<ActiveState | null>(null);
  const [title, setTitle] = useState(note?.title ?? '');
  const titleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const titleRef = useRef(title);
  titleRef.current = title;
  /** 편집기에 마지막으로 넣었거나 편집기에서 받은 본문 — 다른 기기에서 바뀐 것만 다시 넣으려고 */
  const shown = useRef<unknown>(note?.content);
  const editing = useRef(false);
  // AI 편집 (서버에 키가 있을 때만)
  const ai = useAiStatus();
  const [aiSnap, setAiSnap] = useState<Snapshot | null>(null);
  const openAi = async () => {
    try {
      setAiSnap(await requestSnapshot((m) => editor.current?.post(m)));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  // 제목: 잠깐 멈추면 저장, 화면을 떠날 때도 저장
  const saveTitle = (v: string) => {
    if (titleTimer.current) clearTimeout(titleTimer.current);
    titleTimer.current = setTimeout(() => updateNoteTitle(guid, v), 400);
  };
  useEffect(
    () => () => {
      if (titleTimer.current) clearTimeout(titleTimer.current);
      const n = get('note', guid);
      if (n && titleRef.current !== n.title) updateNoteTitle(guid, titleRef.current);
      // 새로 만들고 아무것도 안 쓴 노트는 남기지 않는다
      if (fresh === '1') discardIfEmpty(guid);
    },
    [guid],
  );
  // 동기화로 이 노트가 바뀌었고 지금 고치는 중이 아니면 편집기에 다시 넣는다
  useEffect(() => {
    if (!note || !ready) return;
    if (note.content !== shown.current && !editing.current) {
      shown.current = note.content;
      editor.current?.post({ type: 'load', content: note.content, editable: note.active, theme: t.scheme, placeholder: PLACEHOLDER });
    }
    if (!editing.current && note.title !== titleRef.current && !titleTimer.current) setTitle(note.title);
  });

  // 다른 화면(노트 기록·공유)에서 돌아오면 그사이 바뀐 본문(되돌리기 등)을 다시 넣을 수 있게 한다
  useFocusEffect(
    useCallback(() => {
      editing.current = false;
    }, []),
  );

  useEffect(() => {
    if (ready) editor.current?.post({ type: 'theme', theme: t.scheme });
  }, [t.scheme, ready]);

  // 본문 작업 줄에 보일 작업 상태 (끝냄·마감·플래그)
  const taskSig = useRef('');
  useEffect(() => {
    if (!ready || !note) return;
    const list = all('task').filter((x) => x.noteGuid === note.guid).map((x) => ({
      guid: x.guid, title: x.title, done: !!x.completed, flagged: x.flagged,
      due: x.due != null ? (x.dueAllDay ? dateLabel(x.due) : `${dateLabel(x.due)} ${timeLabel(x.due)}`) : undefined,
    }));
    const sig = JSON.stringify(list);
    if (sig === taskSig.current) return;
    taskSig.current = sig;
    editor.current?.post({ type: 'tasks', list });
  }, [ready, version, note?.guid]);

  if (!note) {
    return (
      <View style={{ flex: 1, backgroundColor: t.editor }}>
        <Header back title="" />
        <Empty title="노트가 없습니다" body="지워졌거나 다른 기기에서 영구 삭제됐습니다." />
      </View>
    );
  }

  const nb = get('notebook', note.notebookGuid);
  const tags = note.tagGuids.map((g) => get('tag', g)).filter((x) => !!x);
  const readOnly = !note.active;

  const insert = async (fn: () => Promise<InsertNode[]>) => {
    try {
      const nodes = await fn();
      if (nodes.length) editor.current?.post({ type: 'insert', nodes });
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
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
      const href = /^(https?:|mailto:|tel:)/i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
      return editor.current?.post({ type: 'link', href });
    }
    if (a === 'ai') return void openAi();
    if (a === 'more') return void moreSheet((m) => editor.current?.post(m));
    editor.current?.post({ type: 'command', name: a });
  };

  const pickNotebook = () =>
    sheet(
      all('notebook')
        .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
        .map((x) => ({ label: x.stack ? `${x.name}  (${x.stack})` : x.name, selected: x.guid === note.notebookGuid, onPress: () => moveNote(note.guid, x.guid) })),
      '노트북으로 옮기기',
    );

  const addTag = async () => {
    const name = await prompt({ title: '태그 추가', placeholder: '태그 이름 (없으면 새로 만듦)', ok: '추가' });
    if (name?.trim()) safe(() => addTagToNote(note.guid, name));
  };

  // 노트 리마인더 (명세 ④ 노트 하단 종 아이콘)
  const ra = note.attributes;
  const hasReminder = ra.reminderOrder != null;
  const reminderLabel = !hasReminder ? '' : ra.reminderDoneTime ? '리마인더 완료' : ra.reminderTime != null ? `${dateLabel(ra.reminderTime)} ${timeLabel(ra.reminderTime)}` : '리마인더';
  const reminderMenu = () =>
    sheet(
      [
        ...quickTimes().map((q) => ({ label: q.label, onPress: () => { setNoteReminder(note.guid, q.at); void remindersChanged(); } })),
        {
          label: '날짜·시각 직접 적기',
          onPress: async () => {
            const v = await prompt({ title: '리마인더', message: '예) 2026-12-24 09:30', value: ra.reminderTime ? `${toDateInput(ra.reminderTime)} ${toTimeInput(ra.reminderTime)}` : '', ok: '설정' });
            const m = v && /^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})$/.exec(v.trim());
            if (v && !m) return toast('2026-12-24 09:30 처럼 적어 주세요');
            if (m) { setNoteReminder(note.guid, new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime()); void remindersChanged(); }
          },
        },
        { label: '날짜 없이 리마인더 목록에', onPress: () => setNoteReminder(note.guid, null) },
        ...(hasReminder ? [{ label: ra.reminderDoneTime ? '완료 취소' : '완료로 표시', onPress: () => setNoteReminderDone(note.guid, !ra.reminderDoneTime) }] : []),
        ...(hasReminder ? [{ label: '리마인더 지우기', danger: true, onPress: () => clearNoteReminder(note.guid) }] : []),
      ],
      '리마인더',
    );
  // 이 노트의 작업
  const noteTasks = all('task').filter((x) => x.noteGuid === note.guid).sort((a, b) => a.order - b.order);
  // 작업 추가 = 본문에 작업 줄 넣기 (Evernote처럼 작업은 본문 안에)
  const addNoteTask = async () => {
    const v = await prompt({ title: '작업 추가', placeholder: '작업 이름', ok: '추가' });
    if (!v?.trim()) return;
    const task = safe(() => createTask({ title: v, noteGuid: note.guid }));
    if (task && !readOnly) editor.current?.post({ type: 'insert', nodes: [{ type: 'noteTask', attrs: { guid: task.guid, title: task.title } }] });
  };
  const tasksMenu = () =>
    sheet(
      [
        ...noteTasks.map((x) => ({ label: `${x.completed ? '✓ ' : '○ '}${x.title || '제목 없는 작업'}`, onPress: () => openTask(x.guid) })),
        { label: '+ 작업 추가', onPress: addNoteTask },
        { label: '+ 마감·알림이 있는 작업', onPress: () => newTaskScreen({ noteGuid: note.guid }) },
      ],
      `작업 ${noteTasks.filter((x) => x.completed).length}/${noteTasks.length}`,
    );

  const menu = () =>
    sheet(
      [
        { label: hasReminder ? `리마인더 (${reminderLabel})` : '리마인더 추가', onPress: reminderMenu },
        ...(ai?.enabled ? [{ label: 'AI 편집', onPress: () => void openAi() }] : []),
        { label: '작업 추가', onPress: addNoteTask },
        { label: '일정 추가', onPress: () => newEventScreen({ noteGuid: note.guid }) },
        ...(online()
          ? [
              { label: '공유', onPress: () => void openShare('note', note.guid, titleRef.current) },
              { label: '메일로 보내기', onPress: () => void sendByMail(note.guid, titleRef.current) },
              {
                label: '노트 기록',
                onPress: async () => {
                  const why = await ensureUploaded('note', note.guid);
                  if (why) return toast(why);
                  router.push({ pathname: '/history/[guid]', params: { guid: note.guid, owner: myId() } });
                },
              },
              {
                label: '댓글',
                onPress: async () => {
                  const why = await ensureUploaded('note', note.guid);
                  if (why) return toast(why);
                  router.push({ pathname: '/comments/[guid]', params: { guid: note.guid, owner: myId(), title: titleRef.current } });
                },
              },
            ]
          : []),
        { label: '노트북으로 옮기기', onPress: pickNotebook },
        { label: '태그 추가', onPress: addTag },
        { label: isShortcut('note', note.guid) ? '바로가기에서 빼기' : '바로가기에 넣기', onPress: () => safe(() => toggleShortcut({ kind: 'note', id: note.guid })) },
        { label: '복제', onPress: () => { const c = duplicateNote(note.guid); if (c) router.replace({ pathname: '/note/[guid]', params: { guid: c.guid } }); } },
        { label: '인쇄', onPress: () => void printNote((m) => editor.current?.post(m), titleRef.current, get('notebook', note.notebookGuid)?.name ?? '').catch((e) => toast(e instanceof Error ? e.message : String(e))) },
        { label: 'PDF로 내보내기', onPress: () => void exportPdf((m) => editor.current?.post(m), titleRef.current, get('notebook', note.notebookGuid)?.name ?? '').catch((e) => toast(e instanceof Error ? e.message : String(e))) },
        { label: 'Markdown으로 보내기', onPress: () => void Share.share({ title: note.title || '제목 없음', message: toMarkdown(note.title, note.content) }) },
        {
          label: '노트 정보',
          onPress: () => toast(`만든 날 ${new Date(note.created).toLocaleString('ko-KR')} · 고친 날 ${new Date(note.updated).toLocaleString('ko-KR')} · ${note.contentLength.toLocaleString('ko-KR')}자`),
        },
        { label: '휴지통으로', danger: true, onPress: () => { trashNote(note.guid); toast('휴지통으로 옮겼습니다'); router.back(); } },
      ],
      note.title || '제목 없음',
    );

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.editor }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Header
        back
        left={
          readOnly ? null : (
            <>
              <IconBtn label="실행 취소" disabled={!active?.canUndo} onPress={() => editor.current?.post({ type: 'command', name: 'undo' })}><Undo2 size={20} color={t.ink2} /></IconBtn>
              <IconBtn label="다시 실행" disabled={!active?.canRedo} onPress={() => editor.current?.post({ type: 'command', name: 'redo' })}><Redo2 size={20} color={t.ink2} /></IconBtn>
            </>
          )
        }
        title={<Text style={{ color: t.ink3, fontSize: 12 }} numberOfLines={1}>{readOnly ? '휴지통에 있는 노트 (읽기 전용)' : `${relDate(note.updated)} 수정`}</Text>}
        right={readOnly ? null : <IconBtn label="노트 메뉴" onPress={menu}><MoreHorizontal size={22} color={t.ink2} /></IconBtn>}
      />

      <View style={{ backgroundColor: t.editor }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.path} keyboardShouldPersistTaps="handled">
          <Pressable onPress={readOnly ? undefined : pickNotebook} style={s.pathItem} accessibilityRole="button" accessibilityLabel="노트북 바꾸기">
            <Book size={14} color={t.ink3} />
            {nb?.stack ? (
              <>
                <Text style={[s.pathText, { color: t.ink3 }]}>{nb.stack}</Text>
                <ChevronRight size={12} color={t.ink3} />
              </>
            ) : null}
            <Text style={[s.pathText, { color: t.ink2 }]}>{nb?.name ?? '노트북'}</Text>
          </Pressable>
          {tags.map((tag) => (
            <Pressable
              key={tag.guid}
              onPress={() => (readOnly ? undefined : sheet([
                { label: '태그 노트 보기', onPress: () => router.push({ pathname: '/tag/[guid]', params: { guid: tag.guid } }) },
                { label: '이 노트에서 떼기', danger: true, onPress: () => removeTagFromNote(note.guid, tag.guid) },
              ], `태그 · ${tag.name}`))}
              style={[s.tag, { backgroundColor: tagChipColor(tag.color) ?? t.chip }]}
            >
              <Text style={[s.tagText, { color: t.ink2 }]}>{tag.name}</Text>
              {!readOnly ? <X size={11} color={t.ink3} /> : null}
            </Pressable>
          ))}
          {hasReminder ? (
            <Pressable onPress={readOnly ? undefined : reminderMenu} style={[s.tag, { backgroundColor: t.chip }]} accessibilityLabel={`리마인더: ${reminderLabel}`}>
              <Bell size={11} color={ra.reminderDoneTime ? t.ink3 : t.accent} />
              <Text style={[s.tagText, { color: ra.reminderDoneTime ? t.ink3 : t.accent }]}>{reminderLabel}</Text>
            </Pressable>
          ) : null}
          {noteTasks.length ? (
            <Pressable onPress={tasksMenu} style={[s.tag, { backgroundColor: t.chip }]} accessibilityLabel="이 노트의 작업">
              <CheckCircle2 size={11} color={t.task} />
              <Text style={[s.tagText, { color: t.task }]}>작업 {noteTasks.filter((x) => x.completed).length}/{noteTasks.length}</Text>
            </Pressable>
          ) : null}
          {!readOnly ? (
            <Pressable onPress={addTag} style={[s.tag, { borderColor: t.line, borderWidth: 1, borderStyle: 'dashed' }]} accessibilityLabel="태그 추가">
              <Plus size={11} color={t.ink3} />
              <Text style={[s.tagText, { color: t.ink3 }]}>태그</Text>
            </Pressable>
          ) : null}
        </ScrollView>
        <TextInput
          value={title}
          onChangeText={(v) => {
            setTitle(v);
            saveTitle(v);
          }}
          editable={!readOnly}
          placeholder="제목"
          placeholderTextColor={t.ink3}
          style={[s.title, { color: t.ink }]}
          multiline
          scrollEnabled={false}
          blurOnSubmit
          returnKeyType="next"
          autoFocus={fresh === '1'}
          onSubmitEditing={() => editor.current?.post({ type: 'command', name: 'focusEnd' })}
          onFocus={() => (editing.current = true)}
          onBlur={() => {
            editing.current = focused;
            if (titleTimer.current) clearTimeout(titleTimer.current);
            titleTimer.current = null;
            updateNoteTitle(note.guid, title);
          }}
          maxLength={255}
        />
      </View>

      <EditorView
        ref={editor}
        background={t.editor}
        onReady={() => {
          setReady(true);
          shown.current = note.content;
          editor.current?.post({ type: 'load', content: note.content, editable: !readOnly, theme: t.scheme, placeholder: PLACEHOLDER });
        }}
        onChange={(content) => {
          shown.current = content;
          safe(() => updateNoteContent(note.guid, content));
        }}
        onState={setActive}
        onFocus={(f) => {
          setFocused(f);
          editing.current = f;
        }}
        onError={(m) => toast(m)}
        onFind={editorFinder(note.guid)}
        onOpenTask={(g) => openTask(g)}
        onToggleTask={(g) => { const x = get('task', g); if (x) safe(() => setTaskDone(g, !x.completed)); }}
        onOpenNote={(g) => (get('note', g)?.active ? router.push(`/note/${g}`) : toast('그 노트를 찾지 못했습니다. 지워졌거나 아직 동기화되지 않았습니다.'))}
        onMention={(email, label) => notifyMention(note.guid, email, label)}
      />
      {focused && !readOnly ? <Toolbar active={active} onAction={onAction} ai={!!ai?.enabled} /> : null}
      <AiEditSheet
        snap={aiSnap}
        usage={ai?.dailyLimit ? `오늘 ${ai.usedToday}/${ai.dailyLimit}` : undefined}
        onClose={() => setAiSnap(null)}
        onApply={(how, html) => aiSnap && editor.current?.post({ type: 'apply', how, html, from: aiSnap.from, to: aiSnap.to })}
        onTitle={(v) => { setTitle(v); updateNoteTitle(note.guid, v); }}
      />
    </KeyboardAvoidingView>
  );
}

const PLACEHOLDER = '내용을 입력하세요';

const s = StyleSheet.create({
  path: { alignItems: 'center', gap: 6, paddingHorizontal: 18, paddingTop: 10, paddingBottom: 2 },
  pathItem: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 4, paddingRight: 4 },
  pathText: { fontSize: 13 },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 12, paddingHorizontal: 9, paddingVertical: 4 },
  tagText: { fontSize: 12 },
  title: { fontSize: 26, lineHeight: 34, fontWeight: '700', paddingHorizontal: 18, paddingTop: 8, paddingBottom: 4 },
});
