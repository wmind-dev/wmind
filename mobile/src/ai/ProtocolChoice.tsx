import { Pressable, Text, View } from 'react-native';
import { useUI } from '../ui';
import type { ProtocolSettings } from './server';

export function SettingSwitch({ label, checked, change, disabled }: {
  label: string; checked: boolean; change: (value: boolean) => void; disabled?: boolean;
}) {
  const { colors, s } = useUI();
  return <Pressable accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{ checked, disabled }}
    onPress={() => change(!checked)} disabled={disabled} style={({ pressed }) => [s.row,
      { gap: 12, minHeight: 48, opacity: disabled ? 0.45 : pressed ? 0.7 : 1 }]}>
    <Text style={[s.body, { flex: 1 }]}>{label}</Text>
    <View style={{ width: 48, height: 28, borderRadius: 14, backgroundColor: checked ? colors.brand : colors.hairline,
      padding: 3, alignItems: checked ? 'flex-end' : 'flex-start' }}>
      <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: colors.onAccent }} />
    </View>
  </Pressable>;
}

export function ProtocolChoice({ value, change, disabled }: {
  value: ProtocolSettings; change: (next: ProtocolSettings) => void; disabled?: boolean;
}) {
  const { colors, s, lang } = useUI();
  return <>
    <View accessibilityRole="radiogroup" accessibilityLabel={lang === 'zh' ? '接口协议' : 'API protocol'}
      style={[s.row, { gap: 5, padding: 4, borderRadius: 16, backgroundColor: colors.field }]}>
      {(['chat', 'responses'] as const).map(protocol => {
        const checked = (value.protocol ?? 'chat') === protocol;
        return <Pressable key={protocol} testID={'ai-protocol-' + protocol} accessibilityRole="radio"
          disabled={disabled} accessibilityState={{ checked, disabled }}
          onPress={() => change({ protocol, reasoningSummary: protocol === 'responses' && !!value.reasoningSummary })}
          style={({ pressed }) => ({ flex: 1, borderRadius: 13, padding: 6, minHeight: 44, justifyContent: 'center',
            backgroundColor: pressed ? colors.pressed : checked ? colors.card : 'transparent' })}>
          <Text style={[s.body, { textAlign: 'center', fontWeight: checked ? '600' : '400', color: checked ? colors.accent : colors.dim }]}>
            {protocol === 'chat' ? 'Chat Completions' : 'Responses'}
          </Text>
        </Pressable>;
      })}
    </View>
    {value.protocol === 'responses' && <SettingSwitch label={lang === 'zh' ? '显示模型提供的思考摘要' : 'Show model-provided reasoning summaries'}
      checked={!!value.reasoningSummary} change={reasoningSummary => change({ reasoningSummary })} disabled={disabled} />}
  </>;
}
