import { type ComponentRef, type ReactNode, useEffect, useRef } from 'react';
import { AccessibilityInfo, KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { Button, useUI } from '../ui';
import { cloudStrings } from '../cloudStrings';

export function CloudPageFrame({ title, back, id, children }: {
  title: string; back: () => void; id: string; children: ReactNode;
}) {
  const { s, lang } = useUI();
  const heading = useRef<ComponentRef<typeof Text>>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (heading.current) AccessibilityInfo.sendAccessibilityEvent(heading.current, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, [title]);
  return <KeyboardAvoidingView testID={id} style={s.page} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <View style={s.page} onAccessibilityEscape={back}>
      <View style={[s.row, { padding: 8, gap: 6, width: '100%', maxWidth: 680, alignSelf: 'center' }]}>
        <Button testID={id + '-back'} icon="chevron-left" label={cloudStrings[lang].back} action={back} />
        <Text ref={heading} accessibilityRole="header" style={[s.h2, { flex: 1 }]}>{title}</Text>
      </View>
      <ScrollView key={title} style={{ flex: 1 }} keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ alignSelf: 'center', width: '100%', maxWidth: 680, padding: 16, gap: 10 }}>
        {children}
      </ScrollView>
    </View>
  </KeyboardAvoidingView>;
}
