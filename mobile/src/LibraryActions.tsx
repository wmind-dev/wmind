import { useCallback, useEffect, useState } from 'react';
import { BackHandler, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import Animated, { cancelAnimation, useAnimatedStyle, useDerivedValue, useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated';
import { LibraryBackdrop } from './LibraryBackdrop';
import { LibrarySurface } from './LibraryGlass';
import { ACTION_DRAG, ACTION_TAP, FAB_SIZE, dragLens } from './libraryMotion';
import { strings } from './strings';
import { useUI } from './ui';

export function LibraryActions({ scroll, inset, top, bottom, load, create }: {
  scroll: SharedValue<number>; inset: number; top: number; bottom: number; load: () => void; create: () => void;
}) {
  const { s, lang, colors, reducedMotion } = useUI();
  const [open, setOpen] = useState(false);
  const t = strings[lang];
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const strain = useSharedValue(0);
  const angle = useSharedValue(0);
  const layout = useSharedValue({ width: 0, height: 0 });
  const start = useSharedValue({ x: 0, y: 0 });
  const multiple = useSharedValue(false);
  const progress = useSharedValue(0);
  const spring = { stiffness: 420, damping: 28, mass: 0.65 } as const;
  const toggle = useCallback(() => setOpen(previous => !previous), []);
  const close = () => setOpen(false);

  useEffect(() => {
    progress.value = reducedMotion ? Number(open) : withSpring(Number(open), spring);
    if (!open) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { setOpen(false); return true; });
    return () => subscription.remove();
  }, [open, reducedMotion, progress]);
  const pan = Gesture.Pan().enabled(!open).maxPointers(1).minDistance(ACTION_DRAG)
    .onTouchesDown(event => { if (event.numberOfTouches === 1) multiple.value = false; else multiple.value = true; })
    .onStart(() => {
      cancelAnimation(x); cancelAnimation(y); cancelAnimation(strain);
      start.value = { x: x.value, y: y.value };
    })
    .onUpdate(e => {
      if (multiple.value) return;
      const { width, height } = layout.value;
      const next = dragLens(start.value, e.translationX, e.translationY, {
        width: width - 2 * inset - FAB_SIZE, height: height - top - bottom - FAB_SIZE,
      }, reducedMotion);
      x.value = next.x; y.value = next.y; angle.value = next.angle; strain.value = next.strain;
    })
    .onFinalize((_e, success) => {
      // A failed recognizer should not interrupt an in-flight return after a tap.
      if (!success && strain.value === 0 && x.value === 0 && y.value === 0) return;
      x.value = reducedMotion ? 0 : withSpring(0, { ...spring, overshootClamping: true });
      y.value = reducedMotion ? 0 : withSpring(0, { ...spring, overshootClamping: true });
      strain.value = reducedMotion ? 0 : withSpring(0, spring);
    });
  const tap = Gesture.Tap().maxDistance(ACTION_TAP).maxDuration(450).maxDelay(250).numberOfTaps(1)
    .onTouchesDown(event => { multiple.value = event.numberOfTouches > 1; })
    .onEnd((_e, success) => { if (success && !multiple.value) scheduleOnRN(toggle); });
  const sample = useDerivedValue(() => x.value * 65536 + y.value * 128 + scroll.value);
  const position = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { translateY: y.value }] }));
  const lens = useAnimatedStyle(() => ({ transform: [
    { rotate: angle.value + 'rad' }, { scaleX: 1 + 0.23 * strain.value }, { scaleY: 1 - 0.14 * strain.value },
    { rotate: -angle.value + 'rad' },
  ] }));
  const icon = useAnimatedStyle(() => ({ transform: [{ rotate: (progress.value * 45) + 'deg' }] }));
  const tray = useAnimatedStyle(() => ({ transform: [
    { translateY: 12 * (1 - progress.value) }, { scale: 0.65 + 0.35 * progress.value },
  ], opacity: Math.max(0, Math.min(1, 2 * progress.value)) }));
  function action(work: () => void) { close(); work(); }

  return <View pointerEvents="box-none" style={StyleSheet.absoluteFill}
    onLayout={e => { const { width, height } = e.nativeEvent.layout; layout.value = { width, height }; }}>
    {open && <Pressable accessible={false} importantForAccessibility="no" style={StyleSheet.absoluteFill} onPress={close} />}
    <View accessibilityViewIsModal={open} pointerEvents="box-none"
      style={{ position: 'absolute', right: inset, bottom, alignItems: 'flex-end', flexDirection: 'column-reverse', gap: 8 }}>
      <GestureDetector gesture={Gesture.Race(pan, tap)}>
        <Animated.View testID="home-fab" accessible accessibilityRole="button" accessibilityLabel={t.libraryActions}
          accessibilityHint={t.dragActions} accessibilityState={{ expanded: open }} onAccessibilityTap={toggle}
          accessibilityActions={[{ name: 'activate' }]} onAccessibilityAction={e => {
            if (e.nativeEvent.actionName === 'activate') toggle();
          }} onAccessibilityEscape={close} style={[styles.trigger, position]}>
          <Animated.View style={[StyleSheet.absoluteFill, lens]} pointerEvents="none">
            {Platform.OS === 'android' ? <>
              <View style={[s.glass, StyleSheet.absoluteFill, { borderRadius: FAB_SIZE / 2 }]} />
              <LibraryBackdrop mode="lens" signal={sample} />
              <View style={[StyleSheet.absoluteFill, { borderRadius: FAB_SIZE / 2, borderWidth: StyleSheet.hairlineWidth,
                borderColor: colors.hairline, backgroundColor: colors.card + '91' }]} />
            </> : <LibrarySurface style={{ flex: 1 }} radius={FAB_SIZE / 2}>{null}</LibrarySurface>}
          </Animated.View>
          <Animated.View style={icon} pointerEvents="none"><Feather name="plus" size={25} color={colors.accent} /></Animated.View>
        </Animated.View>
      </GestureDetector>
      {open && <Animated.View style={[{ transformOrigin: 'bottom right' }, tray]}>
        <LibrarySurface style={{ padding: 4, minWidth: 144 }}>
          {([{ id: 'import', title: t.importFile, icon: 'upload', run: load },
            { id: 'new', title: t.newMap, icon: 'plus', run: create }] as const).map(item =>
            <Pressable testID={'home-fab-' + item.id} key={item.id} accessibilityRole="button" onPress={() => action(item.run)}
              style={({ pressed }) => [s.row, { paddingHorizontal: 14, minHeight: 46, gap: 8, borderRadius: 18,
                backgroundColor: pressed ? colors.pressed : undefined }]}>
              <Feather name={item.icon} size={19} color={colors.accent} />
              <Text style={s.body}>{item.title}</Text>
            </Pressable>)}
        </LibrarySurface>
      </Animated.View>}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  trigger: { width: FAB_SIZE, height: FAB_SIZE, alignItems: 'center', justifyContent: 'center' },
});
