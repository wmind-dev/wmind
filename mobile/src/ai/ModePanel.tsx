import { useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import type { WmindDocument } from '@/editor/model/types';
import { CloudAI, useSaveAIDocument } from '../Cloud';
import { cloudStrings } from '../cloudStrings';
import { Panel, useUI, type Icon } from '../ui';
import { localCopy } from './copy';
import { LocalPanel } from './LocalPanel';

type Mode = 'server' | 'local';
export function AIModePanel({ close, create }: { close: () => void; create?: (doc: WmindDocument) => boolean }) {
  const { s, lang, colors } = useUI();
  const t = cloudStrings[lang];
  const a = localCopy[lang];
  const choice = useRef<Mode | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const [page, setPage] = useState<Mode>();
  const saveLocal = useSaveAIDocument();
  const choose = (mode: Mode) => {
    if (choice.current) return;
    choice.current = mode;
    setPending(true);
  };
  const finish = () => {
    const next = choice.current;
    if (!next) return;
    choice.current = undefined;
    setPage(next);
  };
  if (page === 'server') return <CloudAI aiEntry={create ? 'ai' : 'aiSettings'} close={close} create={create} />;
  if (page === 'local') return <LocalPanel isNew={!!create} close={close} save={doc => {
    if (create) { const saved = create(doc); if (saved) close(); return saved; }
    if (!saveLocal) throw Error('saveFailed');
    saveLocal(doc);
    return true;
  }} />;
  function option(mode: Mode, name: string, detail: string, icon: Icon) {
    return <Pressable testID={'ai-mode-' + mode} accessibilityRole="button" accessibilityLabel={[name, detail].join(', ')}
      onPress={() => choose(mode)} style={({ pressed }) => [s.card, s.row, { gap: 12, minHeight: 58,
        backgroundColor: pressed ? colors.pressed : colors.field }]}>
      <Feather name={icon} size={21} color={colors.accent} />
      <View style={{ flex: 1, gap: 3 }}><Text style={s.body}>{name}</Text><Text style={s.small}>{detail}</Text></View>
      <Feather name="chevron-right" size={18} color={colors.dim} />
    </Pressable>;
  }
  return <Panel title={create ? t.ai : t.aiSettings} close={close} compact visible={!pending} onDismiss={finish} canClose={() => !choice.current}>
    <Text style={s.small}>{a.mode}</Text>
    {option('server', a.server, a.serverDetail, 'server')}
    {option('local', a.phone, a.phoneDetail, 'smartphone')}
  </Panel>;
}
