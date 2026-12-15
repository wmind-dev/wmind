import { useState } from 'react';
import { Pressable, Text } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { Button, Panel, useUI, type Icon } from './ui';
import { type LibraryView } from './libraryView';

const layouts: { mode: LibraryView; icon: Icon; zh: string; en: string }[] = [
  { mode: 'grid', icon: 'grid', zh: '宫格', en: 'Grid' },
  { mode: 'list', icon: 'list', zh: '紧凑列表', en: 'Compact list' },
  { mode: 'large', icon: 'image', zh: '大图', en: 'Large previews' },
];

export function HomeViewPicker({ view, choose }: { view: LibraryView; choose: (view: LibraryView) => void }) {
  const { lang, colors, s } = useUI();
  const [state, setState] = useState<'closed' | 'open' | 'exiting'>('closed');
  const title = lang === 'zh' ? '导图布局' : 'Library layout';
  const current = layouts.find(option => option.mode === view)!;
  return <>
    <Button testID="home-view" label={title + ' · ' + current[lang]} icon={current.icon} action={() => setState('open')} />
    {state !== 'closed' && <Panel title={title} visible={state === 'open'} close={() => setState('closed')} onDismiss={() => setState('closed')} compact>
      {layouts.map(({ mode, icon, ...labels }) => <Pressable key={mode} testID={'home-view-' + mode}
        accessibilityRole="button" accessibilityState={{ selected: view === mode }}
        style={({ pressed }) => [s.row, { gap: 12, minHeight: 48, borderRadius: 14, padding: 10,
          backgroundColor: pressed ? colors.pressed : view === mode ? colors.field : 'transparent' }]}
        onPress={() => { choose(mode); setState('exiting'); }}>
        <Feather name={icon} size={20} color={colors.ink} />
        <Text style={[s.body, { flex: 1 }]}>{labels[lang]}</Text>
        {view === mode && <Feather name="check" size={20} color={colors.accent} />}
      </Pressable>)}
    </Panel>}
  </>;
}
