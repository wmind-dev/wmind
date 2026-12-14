import { useEffect, useState } from 'react';
import { AccessibilityInfo, AppState, View } from 'react-native';
import { Canvas, Group, LinearGradient, Path, Rect, vec } from '@shopify/react-native-skia';
import { cancelAnimation, Easing, useDerivedValue, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { RIBBONS } from '@/lib/loading-ribbons';
import { useUI } from './ui';
import { strings } from './strings';

// Same vector paths, viewBox, size variants and 2.4 s sweep as web/src/components/ui/loading-mark.tsx.
const widths = { default: 72, small: 40, inline: 20 };
const silhouette = RIBBONS.join(' ');
const light = ['#cbd0d7', '#aeb6c2', '#858f9e'];
const dark = ['#7d8798', '#657183', '#424e60'];

function useSweep() {
  const [reduce, setReduce] = useState(true);
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    let pending = true;
    const state = AppState.addEventListener('change', next => setActive(next === 'active'));
    const motion = AccessibilityInfo.addEventListener('reduceMotionChanged', value => { pending = false; setReduce(value); });
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (pending) setReduce(value); }).catch(() => {});
    return () => { pending = false; state.remove(); motion.remove(); };
  }, []);
  return active && !reduce;
}

function Shine() {
  const x = useSharedValue(-200);
  const transform = useDerivedValue(() => [{ translateX: x.value }, { skewX: -16 * Math.PI / 180 }]);
  useEffect(() => {
    x.value = withRepeat(withSequence(
      withDelay(288, withTiming(1600, { duration: 1440, easing: Easing.bezier(0.42, 0, 0.58, 1) })),
      withDelay(672, withTiming(-200, { duration: 0 })),
    ), -1);
    return () => cancelAnimation(x);
  }, [x]);
  return <Group clip={silhouette}>
    <Group transform={transform}>
      <Rect x={-110} y={0} width={240} height={1254}>
        <LinearGradient start={vec(-110, 0)} end={vec(130, 0)} colors={['#ffffff00', '#ffffffd9', '#ffffff00']} />
      </Rect>
    </Group>
  </Group>;
}

type MarkSize = keyof typeof widths;

export function BrandingMark({ size, animate = false }: { size: MarkSize; animate?: boolean }) {
  const { colors } = useUI();
  const [edge, face, fold] = colors.dark ? dark : light;
  const width = widths[size];
  const scale = width / 888;
  return <Canvas style={{ width, height: Math.ceil(scale * 606) }}>
    <Group transform={[{ scale }, { translateX: -180 }, { translateY: -314 }]}>
      <Path path={RIBBONS[0]}><LinearGradient start={vec(240, 400)} end={vec(440, 720)} colors={[edge, fold]} /></Path>
      <Path path={RIBBONS[1]}><LinearGradient start={vec(1000, 360)} end={vec(850, 810)} colors={[edge, fold]} /></Path>
      <Path path={RIBBONS[2]}><LinearGradient start={vec(650, 500)} end={vec(790, 870)} colors={[fold, face]} positions={[0, 0.7]} /></Path>
      <Path path={RIBBONS[3]} color={face} />
      {animate && <Shine />}
    </Group>
  </Canvas>;
}

export function BrandingLoader({ label, size = 'default', decorative = false }: {
  label?: string; size?: MarkSize; decorative?: boolean;
}) {
  const { lang } = useUI();
  const animate = useSweep();
  if (decorative) return <BrandingMark size={size} animate={animate} />;
  return <View accessible accessibilityRole="progressbar" accessibilityLabel={label ?? strings[lang].loading}
    accessibilityState={{ busy: true }} accessibilityLiveRegion="polite" pointerEvents="none">
    <BrandingMark size={size} animate={animate} />
  </View>;
}
