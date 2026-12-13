import { useRef, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { useMapSync } from './Cloud';
import type { Entry } from './library';
import { confirmRemoval, Panel, useUI, type Icon } from './ui';
import { strings } from './strings';

type Props = {
  item: Entry; open: (key: string) => void; close: () => void;
  rename: (entry: Entry) => void; shareCopy: (entry: Entry) => void; remove: (entry: Entry) => void;
};

export function MapMenu({ item, open, close, rename, shareCopy, remove }: Props) {
  const { lang, colors, s } = useUI();
  const t = strings[lang];
  const sync = useMapSync(item);
  const [visible, setVisible] = useState(true);
  const queued = useRef<(() => void) | null>(null);
  // Do not present a second native controller until the first has finished dismissing.
  function finish() {
    const action = queued.current;
    if (!action) return;
    queued.current = null;
    close();
    action();
  }
  function select(action: () => void) {
    if (queued.current) return;
    queued.current = action;
    setVisible(false);
    if (Platform.OS !== 'ios') requestAnimationFrame(finish);
  }
  const options: { key: string; icon: Icon; title: string; action: () => void; detail?: string; disabled?: boolean }[] = [
    { key: 'open', icon: 'folder', title: t.open, action: () => open(item.key) },
    { key: 'rename', icon: 'edit-3', title: t.rename, action: () => rename(item) },
    { key: 'sync', icon: sync.icon, title: sync.label, detail: sync.status, action: sync.action, disabled: sync.disabled },
    { key: 'share', icon: 'share', title: t.shareCopy, action: () => shareCopy(item) },
    { key: 'delete', icon: 'trash-2', title: t.removeCopy, action: () => confirmRemoval(
      lang === 'zh' ? '删除「' + item.title + '」？' : 'Delete “' + item.title + '”?',
      t.removeText, () => remove(item), lang) },
  ];
  return <Panel compact title={item.title} visible={visible} onDismiss={finish} close={() => { if (!queued.current) close(); }}>
    <View style={{ gap: 3 }}>
      {options.map(({ key, icon, title, action, detail, disabled }) =>
        <Pressable key={key} testID={'home-menu-' + key} accessibilityRole="button"
          accessibilityLabel={[title, detail].filter(Boolean).join(' · ')}
          accessibilityState={{ disabled }} disabled={disabled} onPress={() => select(action)}
          style={({ pressed }) => [s.row, { borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10,
            minHeight: 48, gap: 14, backgroundColor: pressed ? colors.pressed : 'transparent', opacity: disabled ? 0.5 : 1 }]}>
          <Feather name={icon} color={key === 'delete' ? colors.red : colors.accent} size={20} />
          <View style={{ flex: 1 }}>
            <Text style={[s.body, key === 'delete' && { color: colors.red }]}>{title}</Text>
            {!!detail && <Text style={s.small}>{detail}</Text>}
          </View>
        </Pressable>)}
    </View>
  </Panel>;
}
