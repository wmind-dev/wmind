export type Language = 'zh' | 'en';
export type LanguageMode = Language | 'system';
export const languageOptions: LanguageMode[] = ['system', 'zh', 'en'];
type Storage = { getItemSync: (key: string) => string | null; setItemSync: (key: string, value: string) => void };
const key = 'wmind.ui.language';

export function savedLanguage(storage: Storage): LanguageMode {
  try {
    const value = storage.getItemSync(key);
    if (value === 'zh' || value === 'en') return value;
  } catch { /* A preferences failure must not block access to the library. */ }
  return 'system';
}
export function saveLanguage(storage: Storage, mode: LanguageMode) {
  try { storage.setItemSync(key, mode); return true; } catch { return false; }
}
export function languageFor(mode: LanguageMode, locales: readonly (string | null)[]): Language {
  if (mode !== 'system') return mode;
  for (const locale of locales) {
    const language = locale?.toLowerCase().split(/[-_]/)[0];
    if (language === 'zh' || language === 'en') return language;
  }
  return 'en';
}

export const themeOptions = ['system', 'light', 'dark'] as const;
export type ThemeMode = typeof themeOptions[number];
export type AIService = 'server' | 'local';

function preference<T extends string>(key: string, options: readonly T[]) {
  return {
    read(storage: Storage): T {
      try {
        const saved = storage.getItemSync(key);
        return options.find(value => value === saved) ?? options[0];
      } catch { return options[0]; }
    },
    write(storage: Storage, value: T) {
      try { storage.setItemSync(key, value); return true; } catch { return false; }
    },
  };
}
export const themePreference = preference('wmind.ui.theme', themeOptions);
export const servicePreference = preference<AIService>('wmind.ai.service', ['server', 'local']);
export function darkTheme(mode: ThemeMode, scheme: string | null | undefined) {
  return mode === 'system' ? scheme === 'dark' : mode === 'dark';
}

export function palette(dark: boolean, solid = false) {
  const colors = dark ? {
    page: '#171515', card: '#282524', field: '#373231', hairline: '#514946',
    ink: '#fffaf6', dim: '#d0c5bf', accent: '#ff987a', red: '#ff939b',
    pressed: '#4b3934', tint: '#472d26', muted: '#c6b9b3', veil: '#100c0bb0',
  } : {
    page: '#f7f5f3', card: '#ffffff', field: '#edeae8', hairline: '#e1dad6',
    ink: '#272321', dim: '#625955', accent: '#ae2a0d', red: '#ae1e32',
    pressed: '#f7dfd6', tint: '#ffe9df', muted: '#655c58', veil: '#24181265',
  };
  return { ...colors, dark, onAccent: '#ffffff', brand: '#bd2c09', shade: '#7600007d',
    glass: solid ? colors.card : dark ? '#282524f5' : '#fffffff5' };
}

// Based on the current window, not the device or orientation. Leave space for large text.
export function layoutFor({ width, height, fontScale }: { width: number; height: number; fontScale: number }) {
  const usable = width / Math.max(1, fontScale);
  return { width, height, fontScale, compact: usable < 360, wide: usable >= 720, landscape: width > height, widthLimit: 1120 };
}
