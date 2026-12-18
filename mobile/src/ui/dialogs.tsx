/**
 * 화면 위에 뜨는 것들: 입력 창(prompt), 확인 창, 아래에서 올라오는 메뉴(sheet), 잠깐 뜨는 알림(toast).
 * Alert.prompt가 iOS에만 있어서 직접 만든다. 루트 레이아웃의 <DialogHost />가 그린다.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../lib/theme';

export interface SheetItem {
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  selected?: boolean;
  /** 오른쪽 회색 현재값 (예: 정렬 기준 …… 수정한 날짜) */
  detail?: string;
  /** 오른쪽 켜고 끄기. 누르면 시트를 닫지 않고 값만 바꾼다 */
  toggle?: boolean;
  /** 흐리게, 누를 수 없음 */
  disabled?: boolean;
  /** 위에 구분선 */
  divider?: boolean;
  onPress(): void;
}

type Req =
  | { kind: 'prompt'; title: string; message?: string; value?: string; placeholder?: string; ok?: string; resolve(v: string | null): void }
  | { kind: 'confirm'; title: string; message?: string; ok: string; danger?: boolean; resolve(v: boolean): void }
  | { kind: 'sheet'; title?: string; items: SheetItem[]; resolve(): void }
  | { kind: 'view'; render(close: () => void): ReactNode; resolve(): void };

let push: ((r: Req) => void) | null = null;
let toastFn: ((m: string) => void) | null = null;

export const prompt = (o: { title: string; message?: string; value?: string; placeholder?: string; ok?: string }) =>
  new Promise<string | null>((resolve) => push?.({ kind: 'prompt', ...o, resolve }));
export const confirm = (o: { title: string; message?: string; ok: string; danger?: boolean }) =>
  new Promise<boolean>((resolve) => push?.({ kind: 'confirm', ...o, resolve }));
export const sheet = (items: SheetItem[], title?: string) => new Promise<void>((resolve) => push?.({ kind: 'sheet', title, items, resolve }));
export const toast = (m: string) => toastFn?.(m);
/** 아래에서 올라오는 시트에 아무 내용이나 (보기 옵션처럼 시트 안에서 펼쳐지는 메뉴) */
export const sheetView = (render: (close: () => void) => ReactNode) => new Promise<void>((resolve) => push?.({ kind: 'view', render, resolve }));

/** 오류를 알림으로 */
export function safe<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e));
    return undefined;
  }
}

export function DialogHost() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [req, setReq] = useState<Req | null>(null);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    push = (r) => {
      setText(r.kind === 'prompt' ? (r.value ?? '') : '');
      setReq(r);
    };
    toastFn = (m) => {
      setMsg(m);
      if (toastTimer.current) clearTimeout(toastTimer.current);
      toastTimer.current = setTimeout(() => setMsg(null), 3000);
    };
    return () => {
      push = null;
      toastFn = null;
    };
  }, []);

  const close = (v?: unknown) => {
    if (!req) return;
    if (req.kind === 'prompt') req.resolve(typeof v === 'string' ? v : null);
    else if (req.kind === 'confirm') req.resolve(v === true);
    else req.resolve();
    setReq(null);
  };

  const card = { backgroundColor: t.panel, borderColor: t.line };
  return (
    <>
      <Modal visible={!!req && req.kind !== 'sheet' && req.kind !== 'view'} transparent animationType="fade" onRequestClose={() => close()}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.center}>
          <Pressable style={s.backdrop} onPress={() => close()} />
          {req && req.kind !== 'sheet' && req.kind !== 'view' && (
            <View style={[s.dialog, card]}>
              <Text style={[s.title, { color: t.ink }]}>{req.title}</Text>
              {req.message ? <Text style={[s.message, { color: t.ink2 }]}>{req.message}</Text> : null}
              {req.kind === 'prompt' && (
                <TextInput
                  autoFocus
                  value={text}
                  onChangeText={setText}
                  placeholder={req.placeholder}
                  placeholderTextColor={t.ink3}
                  onSubmitEditing={() => close(text)}
                  style={[s.input, { color: t.ink, borderColor: t.line, backgroundColor: t.app }]}
                  selectTextOnFocus
                />
              )}
              <View style={s.row}>
                <Pressable onPress={() => close()} style={s.btn} accessibilityRole="button">
                  <Text style={[s.btnText, { color: t.ink2 }]}>취소</Text>
                </Pressable>
                <Pressable onPress={() => close(req.kind === 'prompt' ? text : true)} style={s.btn} accessibilityRole="button">
                  <Text style={[s.btnText, { color: req.kind === 'confirm' && req.danger ? t.danger : t.primary, fontWeight: '700' }]}>
                    {req.kind === 'prompt' ? (req.ok ?? '확인') : req.ok}
                  </Text>
                </Pressable>
              </View>
            </View>
          )}
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={req?.kind === 'sheet' || req?.kind === 'view'} transparent animationType="slide" onRequestClose={() => close()}>
        <View style={s.sheetWrap}>
          <Pressable style={s.backdrop} onPress={() => close()} accessibilityLabel="닫기" />
          {req?.kind === 'view' && (
            <View style={[s.sheet, card, { paddingBottom: insets.bottom + 8 }]}>
              <View style={[s.grabber, { backgroundColor: t.line }]} />
              <ScrollView style={{ maxHeight: 620 }}>{req.render(() => close())}</ScrollView>
            </View>
          )}
          {req?.kind === 'sheet' && (
            <View style={[s.sheet, card, { paddingBottom: insets.bottom + 8 }]}>
              <View style={[s.grabber, { backgroundColor: t.line }]} />
              {req.title ? <Text style={[s.sheetTitle, { color: t.ink3 }]} numberOfLines={1}>{req.title}</Text> : null}
              <ScrollView style={{ maxHeight: 520 }}>
                {req.items.map((it, i) => (
                  <SheetRow key={i} item={it} onPress={() => {
                    if (it.toggle !== undefined) return it.onPress();
                    close();
                    setTimeout(it.onPress, Platform.OS === 'ios' ? 350 : 0);
                  }} />
                ))}
              </ScrollView>
            </View>
          )}
        </View>
      </Modal>

      {msg ? (
        <View pointerEvents="none" style={[s.toast, { top: insets.top + 10 }]}>
          <Text style={[s.toastText, { backgroundColor: t.accent }]}>{msg}</Text>
        </View>
      ) : null}
    </>
  );
}

/** 시트 한 줄: 아이콘 · 글자 …… 현재값 / 켜고 끄기. 켜진 토글 줄은 글자도 강조색 (실물 Evernote) */
export function SheetRow({ item: it, onPress }: { item: SheetItem; onPress(): void }) {
  const t = useTheme();
  const [on, setOn] = useState(!!it.toggle);
  useEffect(() => setOn(!!it.toggle), [it.toggle]);
  const isToggle = it.toggle !== undefined;
  const color = it.disabled ? t.ink3 : it.danger ? t.danger : it.selected || (isToggle && on) ? t.accent : t.ink;
  return (
    <>
      {it.divider ? <View style={[s.divider, { backgroundColor: t.line }]} /> : null}
      <Pressable
        onPress={() => { if (isToggle) setOn(!on); onPress(); }}
        disabled={it.disabled}
        style={({ pressed }) => [s.item, pressed && { backgroundColor: t.surface }, it.disabled && { opacity: 0.45 }]}
        accessibilityRole={isToggle ? 'switch' : 'button'}
        accessibilityState={isToggle ? { checked: on, disabled: it.disabled } : { disabled: it.disabled, selected: it.selected }}
        accessibilityLabel={it.label}
      >
        {it.icon ? <View style={s.itemIcon}>{it.icon}</View> : null}
        <Text style={[s.itemText, { color, fontWeight: it.selected ? '600' : '400' }]} numberOfLines={1}>{it.label}</Text>
        {it.detail ? <Text style={[s.itemDetail, { color: t.ink3 }]} numberOfLines={1}>{it.detail}</Text> : null}
        {isToggle ? (
          <Switch value={on} onValueChange={() => { setOn(!on); onPress(); }} disabled={it.disabled}
            trackColor={{ true: t.accent, false: t.line }} thumbColor="#fff" {...(Platform.OS === 'web' ? { activeThumbColor: '#fff' } : null)} />
        ) : null}
        {it.selected && !isToggle ? <Text style={{ color: t.accent, fontSize: 16 }}>✓</Text> : null}
      </Pressable>
    </>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.4)' },
  dialog: { width: '100%', maxWidth: 380, borderRadius: 14, padding: 20, borderWidth: StyleSheet.hairlineWidth },
  title: { fontSize: 17, fontWeight: '700', marginBottom: 6 },
  message: { fontSize: 14, lineHeight: 20, marginBottom: 6 },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, marginTop: 10 },
  row: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 16, gap: 4 },
  btn: { paddingHorizontal: 14, paddingVertical: 10 },
  btnText: { fontSize: 16 },
  sheetWrap: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingTop: 8, borderWidth: StyleSheet.hairlineWidth },
  grabber: { width: 36, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: 8 },
  sheetTitle: { fontSize: 13, paddingHorizontal: 20, paddingBottom: 6 },
  item: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, minHeight: 52, gap: 4 },
  itemIcon: { width: 32 },
  itemText: { fontSize: 16, flex: 1 },
  itemDetail: { fontSize: 13, marginLeft: 8, maxWidth: '45%' },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 4 },
  toast: { position: 'absolute', left: 24, right: 24, alignItems: 'center' },
  toastText: { color: '#fff', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8, fontSize: 14, fontWeight: '600', overflow: 'hidden' },
});
