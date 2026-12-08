import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, type TextInputProps } from 'react-native';
import { useTheme } from '../lib/theme';

export function Field(props: TextInputProps & { label: string }) {
  const t = useTheme();
  return (
    <>
      <Text style={[f.label, { color: t.ink2 }]}>{props.label}</Text>
      <TextInput placeholderTextColor={t.ink3} {...props} style={[f.input, { color: t.ink, borderColor: t.line, backgroundColor: t.panel }, props.style]} />
    </>
  );
}

export function Button({ title, onPress, busy, kind = 'primary', disabled }: { title: string; onPress(): void; busy?: boolean; kind?: 'primary' | 'plain'; disabled?: boolean }) {
  const t = useTheme();
  const primary = kind === 'primary';
  return (
    <Pressable
      onPress={onPress}
      disabled={busy || disabled}
      accessibilityRole="button"
      style={({ pressed }) => [f.btn, primary ? { backgroundColor: t.primary } : { backgroundColor: 'transparent' }, (pressed || disabled) && { opacity: 0.7 }]}
    >
      {busy ? <ActivityIndicator color={primary ? '#fff' : t.primary} /> : <Text style={[f.btnText, { color: primary ? '#fff' : t.accent }]}>{title}</Text>}
    </Pressable>
  );
}

const f = StyleSheet.create({
  label: { fontSize: 13, fontWeight: '600', marginTop: 14, marginBottom: 6 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, height: 48, fontSize: 16 },
  btn: { height: 50, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginTop: 14 },
  btnText: { fontSize: 16, fontWeight: '700' },
});
