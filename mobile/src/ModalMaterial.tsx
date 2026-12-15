import { Platform, StyleSheet, View } from 'react-native';

// Native RN Modal on Android lives in a different window. Never sample across
// windows or substitute decorative art for the real backdrop.
function resolve() {
  if (Platform.OS !== 'ios') return;
  try {
    const api: typeof import('expo-glass-effect') = require('expo-glass-effect');
    if (api.isGlassEffectAPIAvailable() && api.isLiquidGlassAvailable()) return api.GlassView;
  } catch { /* A build without native glass uses the acrylic fallback. */ }
}
const Glass = resolve();

export const nativeModalMaterial = (enabled: boolean, solid: boolean) => enabled && !solid && !!Glass;

export function ModalMaterial({ native }: { native: boolean }) {
  if (!native || !Glass) return null;
  return <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[StyleSheet.absoluteFill, { borderRadius: 28 }]}>
    <Glass glassEffectStyle="regular" style={[StyleSheet.absoluteFill, { borderRadius: 28 }]} />
  </View>;
}
