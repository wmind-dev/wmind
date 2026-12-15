import { useId, type ReactNode } from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { LibraryBackdrop, nativeLibraryGlassAvailable } from './LibraryBackdrop';
import { androidMaterial } from './libraryGlassPolicy';
import { SystemGlass } from './systemGlass';
import { useUI } from './ui';

function resolveNamedSource() {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 33 ||
      process.env.EXPO_PUBLIC_LIBRARY_GLASS === '0') return undefined;
  try {
    const api: typeof import('expo-android-glass-view') = require('expo-android-glass-view');
    const info = api.getBackdropInfo();
    // 2.2.1 chooses the platform backdrop automatically on Android 37.2+.
    // Keep Android on the scoped renderer while that path cannot be opted out of.
    // Both flags describe the Android 37.2 setters, not ordinary RenderNode access.
    if (!info.supported && !info.renderNodeSupported) return api;
  } catch { /* Missing native view managers: keep the library functional. */ }
}
const namedSource = resolveNamedSource();

export function LibraryGlassProvider({ children }: { children: ReactNode }) {
  return children;
}

// Never wrap actual controls in the sampled subtree. The decorative sibling
// contains only a bounded native projection of explicitly marked home cards.
export function LibrarySurface({ children, style, radius = 24, signal, testID }: {
  children: ReactNode; style?: StyleProp<ViewStyle>; radius?: number; signal?: SharedValue<number>; testID?: string;
}) {
  const { colors, s } = useUI();
  const name = useId();
  const translucent = colors.glass !== colors.card;
  const system = translucent && SystemGlass;
  const platform = translucent && Platform.OS === 'android' && !!signal && nativeLibraryGlassAvailable()
    ? androidMaterial(Number(Platform.Version), !!namedSource, !namedSource)
    : 'themed';
  const material = system || platform !== 'themed';
  const backing = material ? styles.backing : Platform.OS === 'android' ? { backgroundColor: colors.card } : undefined;
  return <View testID={testID} style={[s.glass, { borderRadius: radius }, backing, style]}>
    {material && <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}>
      {system && SystemGlass && <SystemGlass style={StyleSheet.absoluteFill} glassEffectStyle="regular" />}
      {signal && (platform === 'refraction' && namedSource ? <>
        <namedSource.GlassBackdropSource name={name} style={[StyleSheet.absoluteFill, { backgroundColor: colors.page }]}>
          <LibraryBackdrop mode="projection" signal={signal} />
        </namedSource.GlassBackdropSource>
        {/* Opaque, outside the named source: raw copied text never shows behind the lens. */}
        <View collapsable={false} style={[StyleSheet.absoluteFill, { backgroundColor: colors.card }]} />
        <namedSource.AndroidGlassView style={StyleSheet.absoluteFill} backdropSource={name}
          blurRadius={0}
          cornerRadius={radius} cornerCurve="circular" theme={colors.dark ? 'dark' : 'light'}
          glassEffectStyle="regular" tintColor={colors.card + (colors.dark ? 'a8' : '58')}
          fallbackColor={colors.card} />
      </> : platform === 'blur' ? <>
        <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.page }]} />
        <LibraryBackdrop mode="blur" signal={signal} />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.card + '91' }]} />
      </> : null)}
    </View>}
    {children}
  </View>;
}

const styles = StyleSheet.create({ backing: { backgroundColor: 'transparent' } });
