import { StyleSheet, View } from 'react-native';
import { SystemGlass } from './systemGlass';

// RN Modal owns a different Android window. Never sample a second window or
// substitute a synthetic backdrop to make its fallback look like refraction.
export const nativeModalMaterial = (enabled: boolean, solid: boolean) => enabled && !solid && !!SystemGlass;

export function ModalMaterial({ native }: { native: boolean }) {
  if (!native || !SystemGlass) return null;
  return <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[StyleSheet.absoluteFill, { borderRadius: 28 }]}>
    <SystemGlass glassEffectStyle="regular" style={[StyleSheet.absoluteFill, { borderRadius: 28 }]} />
  </View>;
}
