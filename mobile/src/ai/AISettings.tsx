import { useRef, useState } from 'react';
import { Keyboard, Pressable, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { CloudAI, useSaveAIDocument } from '../Cloud';
import { cloudStrings } from '../cloudStrings';
import { Panel, useUI } from '../ui';
import { LocalPanel } from './LocalPanel';
import { localCopy } from './copy';

type Mode = 'server' | 'local';

export function AISettings({ close }: { close: () => void }) {
  const { s, lang, colors } = useUI();
  const t = cloudStrings[lang];
  const copy = localCopy[lang];
  const [mode, setMode] = useState<Mode>();
  const [expanded, setExpanded] = useState(false);
  const guard = useRef<(() => boolean) | null>(null);
  const saveLocal = useSaveAIDocument();
  const canChange = () => guard.current?.() !== false;
  const options = [{ id: 'server', title: copy.server }, { id: 'local', title: copy.phone }] as const;
  const selection = options.find(v => v.id === mode)?.title;
  return <Panel title={t.aiSettings} close={close} canClose={canChange}>
    <View style={{ gap: 6 }}>
      <Pressable testID="ai-mode-select" accessibilityRole="combobox" accessibilityState={{ expanded }}
        accessibilityLabel={copy.mode} accessibilityValue={{ text: selection ?? '' }}
        onPress={() => { if (canChange()) { Keyboard.dismiss(); setExpanded(v => !v); } }}
        style={({ pressed }) => [s.row, { gap: 8, minHeight: 48, paddingHorizontal: 14,
          borderRadius: 18, backgroundColor: pressed ? colors.pressed : colors.field }]}>
        <Text style={[s.body, { flex: 1 }]}>{selection ?? copy.mode}</Text>
        <Feather name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={colors.dim} />
      </Pressable>
      {expanded && <View accessibilityRole="radiogroup" style={[s.card, { padding: 4, gap: 4 }]}>
        {options.map(item => <Pressable key={item.id} testID={'ai-mode-' + item.id} accessibilityRole="radio"
          accessibilityState={{ checked: mode === item.id }} onPress={() => {
            if (!canChange()) return;
            setMode(item.id); setExpanded(false);
          }} style={({ pressed }) => [s.row, { gap: 8, minHeight: 48, paddingHorizontal: 14, borderRadius: 14,
            backgroundColor: pressed ? colors.pressed : mode === item.id ? colors.tint : colors.card }]}>
          <Text style={[s.body, { flex: 1 }]}>{item.title}</Text>
          {mode === item.id && <Feather name="check" size={18} color={colors.accent} />}
        </Pressable>)}
      </View>}
    </View>
    {mode === 'server' && <CloudAI aiEntry="aiSettings" close={close} inlineGuard={guard} />}
    {mode === 'local' && <LocalPanel close={close} inlineGuard={guard} isNew={false} save={doc => {
      if (!saveLocal) throw Error('saveFailed');
      saveLocal(doc);
      return true;
    }} />}
  </Panel>;
}
