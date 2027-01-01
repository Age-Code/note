/**
 * 노트 화면 (실물 Evernote 휴대폰, 드라이브 기록 132~133·149·151~153·282~283):
 * 머리 = 흰 동그라미 ‹ / 오른쪽 흰 동그라미 태그+ (편집 중이면 [↶ ↷] 알약) + [공유 | ···] 알약.
 * 본문 = 회색 노트북 이름(누르면 이동) · 태그 줄 · 큰 제목 · 본문(웹과 같은 Tiptap 편집기), 키보드 위 서식 툴바.
 * ··· = 전체 화면 '노트 작업 메뉴'. 휴지통 노트는 '휴지통' 표시 + 아래 '읽기 전용' 알약, 메뉴는 복원·영구 삭제.
 */
import { KAV_BEHAVIOR } from '../../lib/keyboard';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Bell, CalendarPlus, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Link2, Search, Copy, FileCode, FileDown, FolderInput, History, LayoutTemplate, Lock, Mail, MessageSquare, MoreHorizontal, Pin, Printer, Redo2, RotateCcw, Share as ShareIcon, Sparkles, Star, Tag as TagIcon, Trash2, Undo2, X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dateLabel, quickTimes, timeLabel, toDateInput, toTimeInput } from '@core/tasks';
import { remindersChanged } from '../../lib/notify';
import { newEventScreen, newTaskScreen, openTask } from '../../ui/planner';
import { toMarkdown } from '@core/markdown';
import {
  addTagToNote, all, clearNoteReminder, createTask, setTaskDone, discardIfEmpty, setNoteReminder, setNoteReminderDone, duplicateNote, get, getSetting, isShortcut, moveNote, removeTagFromNote, toggleShortcut, trashNote,
  updateNoteContent, updateNoteTitle, useVersion, expungeNote, restoreNote, saveNoteAsTemplate, setNotePinned,
} from '../../lib/store';
import { pickFiles, pickImages } from '../../lib/pick';
import { useTheme } from '../../lib/theme';
import { EditorView, type EditorHandle } from '../../editor/EditorView';
import type { ActiveState, InsertNode } from '../../editor/protocol';
import { editorFinder, moreSheet, notifyMention, tableSheet } from '../../lib/mentions';
import { exportPdf, printNote } from '../../lib/print';
import { Empty, Header, tagChipColor } from '../../ui/kit';
import { NoteActionsModal, type NoteActionItem, type NoteTile } from '../../ui/NoteActions';
import { Toolbar, type ToolAction } from '../../ui/Toolbar';
import { confirm, prompt, safe, sheet, sheetView, toast } from '../../ui/dialogs';
import * as Clipboard from 'expo-clipboard';
import { getServerUrl } from '../../lib/server';
import { openShare } from '../../ui/menus';
import { ensureUploaded, myId, online, sendByMail } from '../../lib/share';
import { useAiStatus } from '../../lib/ai';
import { requestSnapshot } from '../../editor/bridge';
import type { Snapshot } from '../../editor/protocol';
import { AiEditSheet } from '../../ui/AiEdit';
import { DiaryBar, diaryPlaceholder } from '../../ui/DiaryBar';
import { isDiary, noteTitle } from '@core/diary';
import { findTarget } from '@core/search';

export default function NoteScreen() {
  const { guid, fresh, find } = useLocalSearchParams<{ guid: string; fresh?: string; find?: string }>();
  const version = useVersion();
  const t = useTheme();
  const note = get('note', guid);
  const editor = useRef<EditorHandle>(null);
  const [ready, setReady] = useState(false);
  const [focused, setFocused] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [titleFocus, setTitleFocus] = useState(false);
  // 노트 안 찾기 (노트 작업 메뉴 → 찾기)
  // 검색 결과에서 왔으면 찾기 막대를 연 채로 시작해 본문의 찾은 곳으로 간다 (제목·태그로만 걸렸으면 그냥 연다)
  const [target] = useState(() => (find && note ? findTarget(find, note.content) : null));
  const [jumping, setJumping] = useState(!!target);
  const [finding, setFinding] = useState(!!target);
  const [found, setFound] = useState({ index: 0, total: 0 });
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
  const diary = isDiary(note) ? note : null;

  const insert = async (fn: () => Promise<InsertNode[]>) => {
    try {
      const nodes = await fn();
      if (nodes.length) editor.current?.post({ type: 'insert', nodes });
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  const onAction = async (a: ToolAction) => {
    if (a === 'image') return insert(() => pickImages(false, !!diary));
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
    if (a === 'more') return void moreSheet((m) => editor.current?.post(m), (x) => void onAction(x));
    if (a === 'table' && active?.table) return void tableSheet((m) => editor.current?.post(m));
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

  const fail = (e: unknown) => toast(e instanceof Error ? e.message : String(e));
  const share = () => (online() ? void openShare('note', note.guid, titleRef.current) : void Share.share({ title: noteTitle(note), message: toMarkdown(note.title, note.content) }));
  const needUpload = (fn: () => void) => async () => {
    const why = await ensureUploaded('note', note.guid);
    if (why) return toast(why);
    fn();
  };
  const saveTemplate = async () => {
    const name = await prompt({ title: '템플릿으로 저장', value: titleRef.current || '', placeholder: '템플릿 이름', ok: '저장' });
    if (name == null) return;
    if (safe(() => saveNoteAsTemplate(note.guid, name))) toast('템플릿으로 저장했습니다.');
  };
  const pinned = !!note.attributes.pinned;
  const ic = (el: (c: string) => ReactNode, danger?: boolean) => el(danger ? t.danger : t.ink);
  const copyLink = async () => {
    const base = getServerUrl();
    if (!base) return toast('서버에 연결해야 노트 링크를 만들 수 있습니다.');
    await Clipboard.setStringAsync(`${base.replace(/\/+$/, '')}/?note=${encodeURIComponent(note.guid)}`);
    toast('노트 링크를 복사했습니다.');
  };
  const tiles: NoteTile[] = readOnly ? [] : [
    { label: '찾기', icon: <Search size={22} color={t.ink} />, onPress: () => setFinding(true) },
    { label: '공유', icon: <ShareIcon size={22} color={t.ink} />, onPress: share },
    { label: '이동', icon: <FolderInput size={22} color={t.ink} />, onPress: () => void pickNotebook() },
  ];
  const groups: NoteActionItem[][] = readOnly
    ? [
        [{ label: '노트에서 찾기', icon: ic((c) => <Search size={20} color={c} />), onPress: () => setFinding(true) }],
        [{ label: '노트 복원', icon: ic((c) => <RotateCcw size={20} color={c} />), onPress: () => { restoreNote(note.guid); toast('노트를 복원했습니다.'); } }],
        [{
          label: '노트 영구 삭제', danger: true, icon: ic((c) => <Trash2 size={20} color={c} />, true),
          onPress: async () => {
            if (!(await confirm({ title: '노트 영구 삭제', message: '이 노트를 영구히 지웁니다. 되돌릴 수 없습니다.', ok: '영구 삭제', danger: true }))) return;
            expungeNote(note.guid);
            router.back();
          },
        }],
      ]
    : [
        [
          { label: '링크 복사', icon: ic((c) => <Link2 size={20} color={c} />), onPress: () => void copyLink() },
          { label: '노트 복제', icon: ic((c) => <Copy size={20} color={c} />), onPress: () => { const c = duplicateNote(note.guid); if (c) router.replace({ pathname: '/note/[guid]', params: { guid: c.guid } }); } },
          ...(ai?.enabled ? [{ label: 'AI 편집', icon: <Sparkles size={20} color={t.accent} />, onPress: () => void openAi() }] : []),
          { label: '작업 추가', icon: ic((c) => <CheckCircle2 size={20} color={c} />), onPress: () => void addNoteTask() },
          { label: '일정 추가', icon: ic((c) => <CalendarPlus size={20} color={c} />), onPress: () => newEventScreen({ noteGuid: note.guid }) },
        ],
        [
          { label: '태그 추가', more: true, icon: ic((c) => <TagIcon size={20} color={c} />), onPress: () => void addTag() },
          { label: hasReminder ? '알리미 바꾸기' : '알리미 추가', detail: hasReminder ? reminderLabel : undefined, more: !hasReminder, icon: ic((c) => <Bell size={20} color={c} />), onPress: () => void reminderMenu() },
        ],
        [
          { label: isShortcut('note', note.guid) ? '바로가기에서 제거' : '바로가기에 추가', icon: ic((c) => <Star size={20} color={c} />), onPress: () => safe(() => toggleShortcut({ kind: 'note', id: note.guid })) },
          { label: pinned ? '노트북 고정 해제' : '노트북에 고정하기', icon: ic((c) => <Pin size={20} color={c} />), onPress: () => { safe(() => setNotePinned(note.guid, !pinned)); toast(pinned ? '고정을 풀었습니다.' : '노트북 맨 위에 고정했습니다.'); } },
        ],
        [{ label: '휴지통으로 옮기기', danger: true, icon: ic((c) => <Trash2 size={20} color={c} />, true), onPress: () => { trashNote(note.guid); toast('휴지통으로 옮겼습니다'); router.back(); } }],
        [
          ...(online()
            ? [
                { label: '메일로 보내기', icon: ic((c) => <Mail size={20} color={c} />), onPress: () => void sendByMail(note.guid, titleRef.current) },
                { label: '노트 기록', more: true, icon: ic((c) => <History size={20} color={c} />), onPress: needUpload(() => router.push({ pathname: '/history/[guid]', params: { guid: note.guid, owner: myId() } })) },
                { label: '댓글', more: true, icon: ic((c) => <MessageSquare size={20} color={c} />), onPress: needUpload(() => router.push({ pathname: '/comments/[guid]', params: { guid: note.guid, owner: myId(), title: titleRef.current } })) },
              ]
            : []),
          { label: '노트 인쇄', icon: ic((c) => <Printer size={20} color={c} />), onPress: () => void printNote((m) => editor.current?.post(m), titleRef.current, nb?.name ?? '').catch(fail) },
          { label: 'PDF로 내보내기', icon: ic((c) => <FileDown size={20} color={c} />), onPress: () => void exportPdf((m) => editor.current?.post(m), titleRef.current, nb?.name ?? '').catch(fail) },
          { label: 'Markdown으로 보내기', icon: ic((c) => <FileCode size={20} color={c} />), onPress: () => void Share.share({ title: noteTitle(note), message: toMarkdown(note.title, note.content) }) },
          { label: '템플릿으로 저장', icon: ic((c) => <LayoutTemplate size={20} color={c} />), onPress: () => void saveTemplate() },
        ],
      ];
  const when = (ms: number) => new Date(ms).toLocaleString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const words = note.contentText.trim() ? note.contentText.trim().split(/\s+/).length : 0;
  const info = {
    title: note.title,
    rows: [
      ['생성됨', when(note.created)],
      ['업데이트됨', when(note.updated)],
      ['노트북', nb?.name ?? '-'],
      ['크기', `${words.toLocaleString('ko-KR')}단어 · ${note.contentLength.toLocaleString('ko-KR')}자`],
      ['URL', note.attributes.sourceURL || '출처가 제공되지 않음'],
    ] as [string, string][],
  };
  const tagsTop = getSetting<boolean>('noteTagsTop') ?? true;

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.editor }} behavior={KAV_BEHAVIOR}>
      {finding ? (
        <FindBar
          initial={jumping && target ? target : ''}
          total={found.total}
          index={found.index}
          editable={!readOnly}
          tags={tags.map((x) => x.name)}
          onQuery={(query, caseSensitive) => editor.current?.post({ type: 'findQuery', query, caseSensitive })}
          onStep={(dir) => editor.current?.post({ type: 'findStep', dir })}
          onReplace={(text, all) => editor.current?.post({ type: 'findReplace', text, all })}
          onClose={() => { editor.current?.post({ type: 'findQuery', query: '', caseSensitive: false }); setFinding(false); setJumping(false); }}
        />
      ) : (
      <NoteHeader
        readOnly={readOnly}
        editing={focused || titleFocus}
        canUndo={!!active?.canUndo}
        canRedo={!!active?.canRedo}
        onUndo={() => editor.current?.post({ type: 'command', name: 'undo' })}
        onRedo={() => editor.current?.post({ type: 'command', name: 'redo' })}
        onTag={() => void addTag()}
        onShare={share}
        onMore={() => setMenuOpen(true)}
      />
      )}

      <View style={{ backgroundColor: t.editor }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.path} keyboardShouldPersistTaps="handled">
          <Pressable onPress={readOnly ? undefined : pickNotebook} style={s.pathItem} accessibilityRole="button" accessibilityLabel="노트북 바꾸기">
            {readOnly ? <Text style={[s.pathText, { color: t.ink3 }]}>휴지통</Text> : nb?.stack ? (
              <>
                <Text style={[s.pathText, { color: t.ink3 }]}>{nb.stack}</Text>
                <ChevronRight size={12} color={t.ink3} />
              </>
            ) : null}
            {readOnly ? null : <Text style={[s.pathText, { color: t.ink3 }]}>{nb?.name ?? '노트북'}</Text>}
          </Pressable>
          {(tagsTop ? tags : []).map((tag) => (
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
        </ScrollView>
        <TextInput
          value={title}
          onChangeText={(v) => {
            setTitle(v);
            saveTitle(v);
          }}
          editable={!readOnly}
          placeholder={diary ? diaryPlaceholder(diary.diary) : '제목'}
          placeholderTextColor={t.ink3}
          style={[s.title, { color: t.ink }]}
          multiline
          scrollEnabled={false}
          blurOnSubmit
          returnKeyType="next"
          autoFocus={fresh === '1'}
          onSubmitEditing={() => editor.current?.post({ type: 'command', name: 'focusEnd' })}
          onFocus={() => { editing.current = true; setTitleFocus(true); }}
          onBlur={() => {
            setTitleFocus(false);
            editing.current = focused;
            if (titleTimer.current) clearTimeout(titleTimer.current);
            titleTimer.current = null;
            updateNoteTitle(note.guid, title);
          }}
          maxLength={255}
        />
        {diary ? <DiaryBar note={diary} readOnly={readOnly} /> : null}
      </View>

      <EditorView
        ref={editor}
        background={t.editor}
        onReady={() => {
          setReady(true);
          shown.current = note.content;
          editor.current?.post({ type: 'load', content: note.content, editable: !readOnly, theme: t.scheme, placeholder: PLACEHOLDER });
          if (jumping && target) editor.current?.post({ type: 'findQuery', query: target, caseSensitive: false, hold: true });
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
        onFindState={(index, total) => setFound({ index, total })}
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
      {readOnly ? (
        <View pointerEvents="none" style={s.readOnlyWrap}>
          <View style={[s.readOnly, { backgroundColor: t.tile }]}>
            <Lock size={13} color={t.ink2} />
            <Text style={{ color: t.ink2, fontSize: 13, fontWeight: '600' }}>읽기 전용</Text>
          </View>
        </View>
      ) : null}
      <NoteActionsModal visible={menuOpen} onClose={() => setMenuOpen(false)} tiles={tiles} groups={groups} info={readOnly ? null : info} />
    </KeyboardAvoidingView>
  );
}

/** 흰 동그라미·알약 단추 (연한 그림자) */
function Round({ children, onPress, label, disabled }: { children: ReactNode; onPress(): void; label: string; disabled?: boolean }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} hitSlop={4}
      style={({ pressed }) => [s.round, { backgroundColor: pressed ? t.surface : t.float, borderColor: t.line, opacity: disabled ? 0.4 : 1 }]}>
      {children}
    </Pressable>
  );
}

/**
 * 노트 안 찾기 막대 (실물 보충 기록 307~310): ‹ [노트에서 찾기 · Aa] ×
 * 아래 줄 = ‹ 1/3 › · 태그 · 바꾸기 ⌄. 바꾸기를 펼치면 둘째 칸 + 바꾸기 / 모두 바꾸기 + ⌃.
 */
function FindBar({ initial, total, index, editable, tags, onQuery, onStep, onReplace, onClose }: {
  /** 검색 결과에서 왔을 때 이미 찾고 있는 글 (키보드는 올리지 않는다) */
  initial: string;
  total: number; index: number; editable: boolean; tags: string[];
  onQuery(q: string, caseSensitive: boolean): void; onStep(dir: 1 | -1): void; onReplace(text: string, all: boolean): void; onClose(): void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState(initial);
  const [cs, setCs] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [rep, setRep] = useState('');
  const change = (v: string, c = cs) => { setQ(v); onQuery(v, c); };
  const box = [fb.box, { backgroundColor: t.tile, borderColor: t.line }];
  const tagSheet = () => void sheetView((close) => (
    <View style={{ paddingHorizontal: 20, paddingBottom: 30 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 14 }}>
        <Text style={{ flex: 1, color: t.ink, fontSize: 17, fontWeight: '700' }}>태그 찾기</Text>
        <Pressable onPress={close} hitSlop={8}><Text style={{ color: t.accent, fontSize: 16, fontWeight: '600' }}>닫기</Text></Pressable>
      </View>
      {tags.length ? tags.map((name) => (
        <Pressable key={name} onPress={() => { close(); change(name); }} style={{ paddingVertical: 12 }}>
          <Text style={{ color: t.ink, fontSize: 16 }}>{name}</Text>
        </Pressable>
      )) : (
        <>
          <Text style={{ color: t.ink, fontSize: 16, fontWeight: '700', textAlign: 'center', marginTop: 8 }}>아직 이 노트에 태그가 없어요</Text>
          <Text style={{ color: t.ink2, fontSize: 14, textAlign: 'center', marginTop: 8, lineHeight: 20 }}>노트 위 태그 단추로 태그를 붙이면, 여기서 그 낱말을 바로 찾을 수 있어요.</Text>
        </>
      )}
    </View>
  ));
  const stepBtn = (dir: 1 | -1) => (
    <Pressable onPress={() => onStep(dir)} disabled={!total} hitSlop={6} accessibilityRole="button" accessibilityLabel={dir < 0 ? '이전' : '다음'} style={{ padding: 4 }}>
      {dir < 0 ? <ChevronLeft size={18} color={total ? t.ink : t.ink3} /> : <ChevronRight size={18} color={total ? t.ink : t.ink3} />}
    </Pressable>
  );
  return (
    <View style={[fb.wrap, { paddingTop: insets.top + 6, backgroundColor: t.editor, borderBottomColor: t.line }]}>
      <View style={fb.row}>
        <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button" accessibilityLabel="찾기 끝내기"><ChevronLeft size={26} color={t.accent} /></Pressable>
        <View style={box}>
          <TextInput value={q} onChangeText={(v) => change(v)} placeholder="노트에서 찾기" placeholderTextColor={t.ink3} autoFocus={!initial} returnKeyType="search"
            onSubmitEditing={() => onStep(1)} accessibilityLabel="노트에서 찾기" style={[fb.input, { color: t.ink }]} />
          <Pressable onPress={() => { setCs(!cs); onQuery(q, !cs); }} accessibilityRole="switch" accessibilityState={{ checked: cs }} accessibilityLabel="대소문자 구분" hitSlop={6}
            style={[fb.aa, cs && { backgroundColor: t.pill }]}>
            <Text style={{ color: cs ? t.accent : t.ink, fontSize: 15, fontWeight: '600' }}>Aa</Text>
          </Pressable>
        </View>
        <Pressable onPress={() => change('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="지우기"><X size={22} color={t.ink2} /></Pressable>
      </View>
      {replacing ? (
        <View style={[fb.row, { paddingLeft: 40, paddingRight: 34 }]}>
          <View style={box}>
            <TextInput value={rep} onChangeText={setRep} placeholder="바꾸기" placeholderTextColor={t.ink3} accessibilityLabel="바꿀 글" style={[fb.input, { color: t.ink }]} />
          </View>
        </View>
      ) : null}
      <View style={[fb.row, { gap: 6 }]}>
        {q ? (
          <>
            {stepBtn(-1)}
            <Text style={{ color: t.ink, fontSize: 15, minWidth: 44, textAlign: 'center' }}>{total ? `${index + 1} / ${total}` : '0 / 0'}</Text>
            {stepBtn(1)}
          </>
        ) : null}
        <Pressable onPress={tagSheet} style={fb.chip} accessibilityRole="button" accessibilityLabel="태그 찾기">
          <TagIcon size={16} color={t.ink2} />
          <Text style={{ color: t.ink2, fontSize: 14 }}>태그</Text>
        </Pressable>
        <View style={{ flex: 1 }} />
        {editable ? (
          replacing ? (
            <>
              <Pressable onPress={() => onReplace(rep, false)} disabled={!total} hitSlop={6}><Text style={[fb.act, { color: total ? t.accent : t.ink3 }]}>바꾸기</Text></Pressable>
              <Pressable onPress={() => onReplace(rep, true)} disabled={!total} hitSlop={6}><Text style={[fb.act, { color: total ? t.accent : t.ink3 }]}>모두 바꾸기</Text></Pressable>
              <Pressable onPress={() => setReplacing(false)} hitSlop={8} accessibilityRole="button" accessibilityLabel="바꾸기 접기"><ChevronUp size={20} color={t.ink2} /></Pressable>
            </>
          ) : (
            <Pressable onPress={() => setReplacing(true)} style={fb.chip} accessibilityRole="button" accessibilityLabel="바꾸기 펼치기">
              <Text style={{ color: t.ink2, fontSize: 14 }}>바꾸기</Text>
              <ChevronDown size={16} color={t.ink2} />
            </Pressable>
          )
        ) : null}
      </View>
    </View>
  );
}

const fb = StyleSheet.create({
  wrap: { paddingHorizontal: 12, paddingBottom: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 40 },
  box: { flex: 1, flexDirection: 'row', alignItems: 'center', height: 40, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, paddingLeft: 12, paddingRight: 6 },
  input: { flex: 1, fontSize: 16, paddingVertical: 0 },
  aa: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 6, paddingVertical: 4 },
  act: { fontSize: 14, fontWeight: '600', paddingHorizontal: 4 },
});

function NoteHeader({ readOnly, editing, canUndo, canRedo, onUndo, onRedo, onTag, onShare, onMore }: {
  readOnly: boolean; editing: boolean; canUndo: boolean; canRedo: boolean;
  onUndo(): void; onRedo(): void; onTag(): void; onShare(): void; onMore(): void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const pill = [s.pill, { backgroundColor: t.float, borderColor: t.line }];
  const half = ({ pressed }: { pressed: boolean }) => [s.half, pressed && { backgroundColor: t.surface }];
  return (
    <View style={[s.head, { paddingTop: insets.top + 6, backgroundColor: t.editor }]}>
      <Round label="뒤로" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}><ChevronLeft size={22} color={t.ink} /></Round>
      <View style={{ flex: 1 }} />
      {readOnly ? (
        <Round label="노트 작업 메뉴" onPress={onMore}><MoreHorizontal size={20} color={t.ink} /></Round>
      ) : (
        <>
          {editing ? (
            <View style={pill}>
              <Pressable onPress={onUndo} disabled={!canUndo} style={half} accessibilityRole="button" accessibilityLabel="실행 취소"><Undo2 size={18} color={canUndo ? t.ink : t.ink3} /></Pressable>
              <View style={[s.sep, { backgroundColor: t.line }]} />
              <Pressable onPress={onRedo} disabled={!canRedo} style={half} accessibilityRole="button" accessibilityLabel="다시 실행"><Redo2 size={18} color={canRedo ? t.ink : t.ink3} /></Pressable>
            </View>
          ) : (
            <Round label="태그 추가" onPress={onTag}><TagIcon size={18} color={t.ink} /></Round>
          )}
          <View style={pill}>
            <Pressable onPress={onShare} style={half} accessibilityRole="button" accessibilityLabel="공유"><ShareIcon size={18} color={t.ink} /></Pressable>
            <View style={[s.sep, { backgroundColor: t.line }]} />
            <Pressable onPress={onMore} style={half} accessibilityRole="button" accessibilityLabel="노트 작업 메뉴"><MoreHorizontal size={20} color={t.ink} /></Pressable>
          </View>
        </>
      )}
    </View>
  );
}

const PLACEHOLDER = '쓰기 시작';

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingBottom: 6 },
  round: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  pill: { flexDirection: 'row', alignItems: 'center', height: 38, borderRadius: 19, borderWidth: StyleSheet.hairlineWidth, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  half: { width: 44, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 19 },
  sep: { width: StyleSheet.hairlineWidth, height: 20 },
  readOnlyWrap: { position: 'absolute', left: 0, right: 0, bottom: 34, alignItems: 'center' },
  readOnly: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, height: 32, borderRadius: 16 },
  path: { alignItems: 'center', gap: 6, paddingHorizontal: 18, paddingTop: 10, paddingBottom: 2 },
  pathItem: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 4, paddingRight: 4 },
  pathText: { fontSize: 13 },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 12, paddingHorizontal: 9, paddingVertical: 4 },
  tagText: { fontSize: 12 },
  title: { fontSize: 26, lineHeight: 34, fontWeight: '700', paddingHorizontal: 18, paddingTop: 8, paddingBottom: 4 },
});
