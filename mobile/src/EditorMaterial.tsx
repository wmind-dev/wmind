import { Platform, StyleSheet, View } from 'react-native';
import { useUI } from './ui';

function systemSurface() {
  if (Platform.OS !== 'ios' || process.env.EXPO_PUBLIC_LIBRARY_GLASS === '0') return;
  try {
    const api: typeof import('@rbayuokt/expo-adaptive-glass') = require('@rbayuokt/expo-adaptive-glass');
    if (api.getGlassDeviceInfo()?.supportsLiveBlur) return api.GlassSurface;
  } catch { /* Expo Go or a build without the native module. */ }
}
const Surface = systemSurface();

export function useEditorMaterial() {
  const { colors } = useUI();
  return Surface && colors.glass !== colors.card ? { backgroundColor: 'transparent' as const } : undefined;
}

// A sibling decoration: no editor subtree or canvas is recorded by this component.
export function EditorMaterial({ radius }: { radius: number }) {
  const { colors } = useUI();
  if (!Surface || colors.glass === colors.card) return null;
  return <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}>
    <Surface style={StyleSheet.absoluteFill} cornerRadius={radius} intensity={0.85} />
  </View>;
}
