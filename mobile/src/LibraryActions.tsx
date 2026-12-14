import { useEffect, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { LibrarySurface } from './LibraryGlass';
import { strings } from './strings';
import { useUI } from './ui';

export function LibraryActions({ inset, bottom, load, create }: {
  inset: number; bottom: number; load: () => void; create: () => void;
}) {
  const { s, lang, colors, reducedMotion } = useUI();
  const [open, setOpen] = useState(false);
  const enter = useSharedValue(reducedMotion ? 1 : 0);
  const expand = useSharedValue(0);
  const t = strings[lang];
  const label = lang === 'zh' ? '文件库操作' : 'Library actions';
  useEffect(() => {
    enter.value = reducedMotion ? 1 : withSpring(1, { stiffness: 330, damping: 25 });
  }, [enter, reducedMotion]);
  useEffect(() => {
    const target = open ? 1 : 0;
    expand.value = reducedMotion ? target : withSpring(target, { stiffness: 380, damping: 26 });
  }, [expand, open, reducedMotion]);
  const entry = useAnimatedStyle(() => ({
    opacity: Math.min(1, enter.value), transform: [{ translateY: (1 - enter.value) * 10 }],
  }));
  const icon = useAnimatedStyle(() => ({ transform: [{ rotate: (expand.value * 45) + 'deg' }] }));
  const tray = useAnimatedStyle(() => ({
    opacity: Math.max(0, Math.min(1, expand.value * 2)),
    transform: [{ scaleX: 0.55 + 0.45 * expand.value }, { scaleY: 0.35 + 0.65 * expand.value }],
  }));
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
      style={[{ position: 'absolute', right: inset, bottom, alignItems: 'flex-end', flexDirection: 'column-reverse', gap: 8 }, entry]}>
      <LibrarySurface radius={27}>
        <Pressable testID="home-fab" accessibilityRole="button" accessibilityLabel={label}
          accessibilityState={{ expanded: open }} onPress={() => setOpen(previous => !previous)}
          style={({ pressed }) => ({ minWidth: 54, minHeight: 54, borderRadius: 27, alignItems: 'center',
            justifyContent: 'center', backgroundColor: pressed ? colors.pressed : undefined })}>
          <Animated.View style={icon}><Feather name="plus" size={25} color={colors.accent} /></Animated.View>
        </Pressable>
      </LibrarySurface>
      {open && <Animated.View style={[{ transformOrigin: 'bottom right' }, tray]}>
        <LibrarySurface style={{ padding: 4, minWidth: 144 }}>
          {([{ id: 'import', title: t.importFile, icon: 'upload', action: load },
            { id: 'new', title: t.newMap, icon: 'plus', action: create }] as const).map(item =>
            <Pressable testID={'home-fab-' + item.id} key={item.id} accessibilityRole="button" onPress={() => invoke(item.action)}
              style={({ pressed }) => [s.row, { paddingHorizontal: 14, minHeight: 46, gap: 8, borderRadius: 18,
                backgroundColor: pressed ? colors.pressed : undefined }]}>
              <Feather name={item.icon} size={19} color={colors.accent} />
              <Text style={s.body}>{item.title}</Text>
            </Pressable>)}
        </LibrarySurface>
      </Animated.View>}
    </Animated.View>
  </View>;
}
