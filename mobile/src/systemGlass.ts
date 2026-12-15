import { Platform } from 'react-native';

function resolveSystemGlass() {
  if (Platform.OS !== 'ios' || process.env.EXPO_PUBLIC_LIBRARY_GLASS === '0') return undefined;
  try {
    const api: typeof import('expo-glass-effect') = require('expo-glass-effect');
    if (api.isLiquidGlassAvailable() && api.isGlassEffectAPIAvailable()) return api.GlassView;
  } catch { /* A development client may not have the native module. */ }
}

export const SystemGlass = resolveSystemGlass();
