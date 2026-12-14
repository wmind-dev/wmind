import { useEffect, useRef, useState } from 'react';
import { Animated, BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { strings } from './strings';
import { useUI } from './ui';

export function LibraryActions({ inset, bottom, load, create }: {
  inset: number; bottom: number; load: () => void; create: () => void;
}) {
  const { s, lang, colors, reducedMotion } = useUI();
  const [open, setOpen] = useState(false);
  const enter = useRef(new Animated.Value(reducedMotion ? 1 : 0)).current;
  const t = strings[lang];
  const label = lang === 'zh' ? '文件库操作' : 'Library actions';
  useEffect(() => {
    if (reducedMotion) { enter.setValue(1); return; }
    const animation = Animated.timing(enter, { toValue: 1, duration: 160, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [enter, reducedMotion]);
  useEffect(() => {
    if (!open) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { setOpen(false); return true; });
    return () => subscription.remove();
  }, [open]);
  const invoke = (action: () => void) => { setOpen(false); action(); };
  return <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
    {open && <Pressable accessible={false} importantForAccessibility="no" style={StyleSheet.absoluteFill}
      onPress={() => setOpen(false)} />}
    <Animated.View accessibilityViewIsModal={open} pointerEvents="box-none"
      style={{ position: 'absolute', right: inset, bottom, alignItems: 'flex-end', flexDirection: 'column-reverse', gap: 8, opacity: enter,
        transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }] }}>
      <Pressable testID="home-fab" accessibilityRole="button" accessibilityLabel={label}
        accessibilityState={{ expanded: open }} onPress={() => setOpen(previous => !previous)}
        style={({ pressed }) => [s.glass, { minWidth: 54, minHeight: 54, borderRadius: 27, alignItems: 'center',
          justifyContent: 'center', opacity: pressed ? 0.76 : 1 }]}>
        <Feather name={open ? 'x' : 'plus'} size={25} color={colors.accent} />
      </Pressable>
      {open && <View style={[s.glass, { padding: 4, minWidth: 144 }]}>
        {([{ id: 'import', title: t.importFile, icon: 'upload', action: load },
          { id: 'new', title: t.newMap, icon: 'plus', action: create }] as const).map(item =>
          <Pressable testID={'home-fab-' + item.id} key={item.id} accessibilityRole="button" onPress={() => invoke(item.action)}
            style={({ pressed }) => [s.row, { paddingHorizontal: 14, minHeight: 46, gap: 8, borderRadius: 18,
              backgroundColor: pressed ? colors.pressed : undefined }]}>
            <Feather name={item.icon} size={19} color={colors.accent} />
            <Text style={s.body}>{item.title}</Text>
          </Pressable>)}
      </View>}
    </Animated.View>
  </View>;
}
