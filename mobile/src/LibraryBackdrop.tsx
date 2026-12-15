import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { Platform, StyleSheet, View, type ViewProps } from 'react-native';
import Animated, { useAnimatedProps, type SharedValue } from 'react-native-reanimated';
import { useUI } from './ui';

type Props = ViewProps & { mode: 'header' | 'blur' | 'projection'; frameSignal?: number };
function resolve() {
  if (process.env.EXPO_PUBLIC_LIBRARY_GLASS === '0' ||
      !(Platform.OS === 'ios' || Platform.OS === 'android' && Number(Platform.Version) >= 31)) return {};
  try {
    const module = requireOptionalNativeModule<{ isSupported(): boolean }>('WmindLibraryGlass');
    if (module) return { module, Material: Animated.createAnimatedComponent(requireNativeView<Props>('WmindLibraryGlass')) };
  } catch { /* A development build without the module falls back to the themed chrome. */ }
  return {};
}
const { module: native, Material } = resolve();

export function nativeLibraryGlassAvailable() {
  try { return !!Material && native?.isSupported() === true; }
  catch { return false; }
}

export function LibraryBackdrop({ mode, signal, extra = 0 }: {
  mode: Props['mode']; signal: SharedValue<number>; extra?: number;
}) {
  const { colors } = useUI();
  const animatedProps = useAnimatedProps(() => ({ frameSignal: signal.value }));
  if (!Material || colors.glass === colors.card || (Platform.OS === 'ios' && mode !== 'header') ||
      !nativeLibraryGlassAvailable()) return null;
  return <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden
    style={[StyleSheet.absoluteFill, { bottom: -extra, overflow: 'hidden' }]}>
    <Material mode={mode} animatedProps={animatedProps} style={StyleSheet.absoluteFill} />
  </View>;
}
