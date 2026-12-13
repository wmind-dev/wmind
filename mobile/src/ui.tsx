import { type ComponentProps, type ReactNode, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';

export const ink = '#172941', dim = '#52647a', teal = '#006d63', red = '#bc3942';
export type Icon = ComponentProps<typeof Feather>['name'];
export const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  page: { flex: 1, backgroundColor: '#f5f7f9' },
  h1: { color: ink, fontSize: 30, lineHeight: 40, fontWeight: '800', letterSpacing: -0.8 },
  h2: { color: ink, fontSize: 19, lineHeight: 26, fontWeight: '700' },
  body: { color: ink, fontSize: 16, lineHeight: 23, fontWeight: '500' },
  small: { color: dim, fontSize: 13, lineHeight: 19 },
  input: { padding: 14, borderRadius: 14, backgroundColor: '#eef2f5', color: ink, fontSize: 17 },
  card: { backgroundColor: 'white', padding: 16, borderRadius: 19 },
  round: { height: 44, width: 44, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  section: { paddingHorizontal: 20, paddingVertical: 14, gap: 12 },
  label: { fontSize: 12, fontWeight: '600' },
});

type ButtonProps = { label: string; icon: Icon; action: () => void; disabled?: boolean; color?: string };
export function Button({ label, icon, action, disabled, color = ink }: ButtonProps) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={action}
    style={({ pressed }) => [s.round, { backgroundColor: pressed ? '#e6eeef' : 'transparent', opacity: disabled ? 0.27 : 1 }]}>
    <Feather name={icon} size={21} color={color} />
  </Pressable>;
}
export function Tool({ label, icon, action, disabled, color = ink }: ButtonProps) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={action}
    style={({ pressed }) => ({ flex: 1, alignItems: 'center', justifyContent: 'center',
      paddingVertical: 9, gap: 5, minHeight: 58, opacity: disabled ? 0.26 : pressed ? 0.5 : 1 })}>
    <Feather name={icon} size={21} color={color} />
    <Text style={[s.label, { color }]}>{label}</Text>
  </Pressable>;
}

export function Panel({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const inset = useSafeAreaInsets();
  return <Modal transparent animationType="slide" onRequestClose={close}>
    <KeyboardAvoidingView style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: '#10223c60' }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <Pressable accessibilityLabel="关闭" onPress={close} style={StyleSheet.absoluteFill} />
      <View style={{ alignSelf: 'center', width: '100%', maxWidth: 660, maxHeight: '88%', backgroundColor: 'white',
        borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingBottom: 14 + inset.bottom }}>
        <View style={[s.row, { marginVertical: 8 }]}>
          <Text style={[s.h2, { flex: 1 }]}>{title}</Text>
          <Button action={close} icon="x" label="关闭" />
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 10, paddingBottom: 8 }}>{children}</ScrollView>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}

export type Request = { label: string; initial?: string; multiline?: boolean; submit: (text: string) => void };
export function Prompt({ request, close }: { request: Request; close: () => void }) {
  const [value, set] = useState(request.initial ?? '');
  const confirm = () => {
    if (!value.trim()) return;
    close();
    request.submit(value.trim());
  };
  return <Panel title={request.label} close={close}>
    <TextInput autoFocus selectTextOnFocus multiline={request.multiline} maxLength={request.multiline ? 2000 : 128}
      style={[s.input, { maxHeight: 160, minHeight: request.multiline ? 78 : 48, textAlignVertical: 'top' }]}
      placeholder={request.label} placeholderTextColor={dim} value={value} onChangeText={set}
      returnKeyType={request.multiline ? 'default' : 'done'} onSubmitEditing={request.multiline ? undefined : confirm} />
    <Pressable accessibilityRole="button" disabled={!value.trim()} onPress={confirm}
      style={[s.card, { backgroundColor: value.trim() ? teal : '#8eaaa6', alignItems: 'center' }]}>
      <Text style={[s.body, { color: 'white', fontWeight: '700' }]}>完成</Text>
    </Pressable>
  </Panel>;
}
export function confirmRemoval(title: string, description: string, remove: () => void) {
  Alert.alert(title, description, [{ text: '取消', style: 'cancel' }, { text: '删除', style: 'destructive', onPress: remove }]);
}
