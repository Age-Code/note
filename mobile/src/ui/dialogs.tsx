/**
 * 화면 위에 뜨는 것들: 입력 창(prompt), 확인 창, 아래에서 올라오는 메뉴(sheet), 잠깐 뜨는 알림(toast).
 * Alert.prompt가 iOS에만 있어서 직접 만든다. 루트 레이아웃의 <DialogHost />가 그린다.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../lib/theme';

export interface SheetItem {
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  selected?: boolean;
  onPress(): void;
}

type Req =
  | { kind: 'prompt'; title: string; message?: string; value?: string; placeholder?: string; ok?: string; resolve(v: string | null): void }
  | { kind: 'confirm'; title: string; message?: string; ok: string; danger?: boolean; resolve(v: boolean): void }
  | { kind: 'sheet'; title?: string; items: SheetItem[]; resolve(): void };

let push: ((r: Req) => void) | null = null;
let toastFn: ((m: string) => void) | null = null;

export const prompt = (o: { title: string; message?: string; value?: string; placeholder?: string; ok?: string }) =>
  new Promise<string | null>((resolve) => push?.({ kind: 'prompt', ...o, resolve }));
export const confirm = (o: { title: string; message?: string; ok: string; danger?: boolean }) =>
  new Promise<boolean>((resolve) => push?.({ kind: 'confirm', ...o, resolve }));
export const sheet = (items: SheetItem[], title?: string) => new Promise<void>((resolve) => push?.({ kind: 'sheet', title, items, resolve }));
export const toast = (m: string) => toastFn?.(m);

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
      <Modal visible={!!req && req.kind !== 'sheet'} transparent animationType="fade" onRequestClose={() => close()}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.center}>
          <Pressable style={s.backdrop} onPress={() => close()} />
          {req && req.kind !== 'sheet' && (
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

      <Modal visible={req?.kind === 'sheet'} transparent animationType="slide" onRequestClose={() => close()}>
        <View style={s.sheetWrap}>
          <Pressable style={s.backdrop} onPress={() => close()} />
          {req?.kind === 'sheet' && (
            <View style={[s.sheet, card, { paddingBottom: insets.bottom + 8 }]}>
              <View style={[s.grabber, { backgroundColor: t.line }]} />
              {req.title ? <Text style={[s.sheetTitle, { color: t.ink3 }]} numberOfLines={1}>{req.title}</Text> : null}
              <ScrollView style={{ maxHeight: 460 }}>
                {req.items.map((it, i) => (
                  <Pressable
                    key={i}
                    onPress={() => {
                      close();
                      setTimeout(it.onPress, Platform.OS === 'ios' ? 350 : 0);
                    }}
                    style={({ pressed }) => [s.item, pressed && { backgroundColor: t.surface }]}
                    accessibilityRole="button"
                  >
                    {it.icon ? <View style={s.itemIcon}>{it.icon}</View> : null}
                    <Text style={[s.itemText, { color: it.danger ? t.danger : t.ink, fontWeight: it.selected ? '700' : '400' }]}>{it.label}</Text>
                    {it.selected ? <Text style={{ color: t.primary, fontSize: 16 }}>✓</Text> : null}
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          )}
        </View>
      </Modal>

      {msg ? (
        <View pointerEvents="none" style={[s.toast, { bottom: insets.bottom + 90 }]}>
          <Text style={s.toastText}>{msg}</Text>
        </View>
      ) : null}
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
  item: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, minHeight: 50 },
  itemIcon: { width: 32 },
  itemText: { fontSize: 16, flex: 1 },
  toast: { position: 'absolute', left: 24, right: 24, alignItems: 'center' },
  toastText: { backgroundColor: 'rgba(30,30,30,0.92)', color: '#fff', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, fontSize: 14, overflow: 'hidden' },
});
