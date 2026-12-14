import type { ReactNode } from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { allowGlass, liveMaterial } from './libraryGlassPolicy';
import { useUI } from './ui';

function resolveGlass() {
  if (!allowGlass(Platform.OS, Platform.Version, process.env.EXPO_PUBLIC_LIBRARY_GLASS)) return;
  try {
    const api: typeof import('@rbayuokt/expo-adaptive-glass') = require('@rbayuokt/expo-adaptive-glass');
    const device = api.getGlassDeviceInfo();
    if (liveMaterial(device, false)) return { ...api, device };
  } catch { /* Missing native module in a development client: keep the library functional. */ }
}
const glass = resolveGlass();

export function LibraryGlassProvider({ children }: { children: ReactNode }) {
  if (!glass) return children;
  return <glass.GlassProvider quality="auto" maxLiveSurfaces={3} adaptivePerformance
    respectLowPowerMode respectReduceTransparency clarity={0.25}>{children}</glass.GlassProvider>;
}

// Only the decorative plate is replaceable; don't remount controls or sheets on a theme change.
export function LibrarySurface({ children, style, radius = 24 }: {
  children: ReactNode; style?: StyleProp<ViewStyle>; radius?: number;
}) {
  const { colors, s } = useUI();
  const live = glass && liveMaterial(glass.device, colors.glass === colors.card);
  return <View style={[s.glass, { borderRadius: radius }, live && styles.backing, style]}>
    {live &&
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}>
        {/* A sibling, never a parent. Android records only these accents, not the list or Skia. */}
        {Platform.OS === 'android' && <glass.GlassBackdrop style={[StyleSheet.absoluteFill, { backgroundColor: colors.card }]}>
          <View style={[styles.glow, { left: -24, top: -32, backgroundColor: colors.accent }]} />
          <View style={[styles.arc, { left: -32, top: -40, borderColor: colors.accent }]} />
          <View style={[styles.arc, { right: -40, bottom: -46, borderColor: '#ff7a36' }]} />
          <View style={[styles.glow, { right: -32, bottom: -38, backgroundColor: '#ff7a36' }]} />
        </glass.GlassBackdrop>}
        <glass.GlassSurface style={StyleSheet.absoluteFill} priority="high" cornerRadius={radius}
          refraction edgeRefraction={0.85} tint="system" intensity={0.72} />
      </View>}
    {children}
  </View>;
}

const styles = StyleSheet.create({
  backing: { backgroundColor: 'transparent' },
  arc: { position: 'absolute', width: 80, height: 80, borderRadius: 40, borderWidth: 4, opacity: 0.32 },
  glow: { position: 'absolute', width: 64, height: 64, borderRadius: 32, opacity: 0.18 },
});
