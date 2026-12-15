import { StyleSheet, View } from 'react-native';
import { useUI } from './ui';
import { SystemGlass as Surface } from './systemGlass';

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
    <Surface style={StyleSheet.absoluteFill} glassEffectStyle="regular" />
  </View>;
}
