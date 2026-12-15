import type { ReactNode } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { LibraryBackdrop } from './LibraryBackdrop';
import { headerMorph } from './libraryMotion';
import { LibrarySurface } from './LibraryGlass';
import { useUI } from './ui';

const AnimatedImage = Animated.createAnimatedComponent(Image);
export function LibraryHeader({ active, offset, safeTop, inset, widthLimit, compact, onSize, children }: {
  active: boolean; offset: SharedValue<number>; safeTop: number; inset: number; widthLimit: number; compact: boolean;
  onSize: (height: number) => void; children: ReactNode;
}) {
  const { s, colors, reducedMotion } = useUI();
  const logo = useAnimatedStyle(() => ({ borderRadius: 10 + 6 * headerMorph(offset.value, reducedMotion) }));
  const word = useAnimatedStyle(() => {
    const p = headerMorph(offset.value, reducedMotion);
    return { transform: [{ translateX: -160 * p }], opacity: 1 - p };
  });
  const veil = useAnimatedStyle(() => ({ opacity: colors.glass === colors.card ? 1 : Math.min(1, Math.max(0, offset.value / 24)) }));
  const tint = colors.page;
  return <View testID="home-header" pointerEvents="box-none" onLayout={e => onSize(e.nativeEvent.layout.height)}
    style={{ position: 'absolute', top: 0, left: 0, right: 0 }}>
    {active && <LibraryBackdrop mode="header" signal={offset} extra={26} />}
    <Animated.View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill,
      colors.glass === colors.card ? { backgroundColor: tint } : { bottom: -26,
        experimental_backgroundImage: 'linear-gradient(180deg, ' + tint +
          'ec 0%, ' + tint + 'c9 43%, ' + tint + '87 62%, ' + tint + '42 78%, ' + tint + '00 100%)' }, veil]} />
    <View pointerEvents="box-none" style={[s.row, { width: '100%', maxWidth: widthLimit, alignSelf: 'center',
      paddingTop: safeTop + 6, paddingBottom: 6, paddingHorizontal: inset, gap: 8 }]}>
      <View accessible accessibilityLabel="Wmind" accessibilityRole="header" pointerEvents="none"
        style={[s.row, { flex: 1, minWidth: 32, gap: 8 }]}>
        <AnimatedImage accessible={false} source={require('../assets/icon.png')} style={[{ width: 32, height: 32 }, logo]} />
        <View importantForAccessibility="no-hide-descendants" style={{ flex: 1, overflow: 'hidden' }}>
          <Animated.View style={word}>
            <Text numberOfLines={1} style={[s.h1, { fontSize: compact ? 22 : 25, lineHeight: 32 }]}>Wmind</Text>
          </Animated.View>
        </View>
      </View>
      <LibrarySurface style={s.row}>{children}</LibrarySurface>
    </View>
  </View>;
}
