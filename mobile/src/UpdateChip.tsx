import { useEffect, useState } from 'react';
import { AppState, Linking, Platform, Pressable, Text, View } from 'react-native';
import { supportedCpuArchitectures } from 'expo-device';
import { nativeApplicationVersion } from 'expo-application';
import { updateChecker, type Update } from './updates';
import Feather from '@expo/vector-icons/Feather';
import { GlassAlert as Alert, useResponsive, useUI } from './ui';
import { strings } from './strings';

const version = nativeApplicationVersion;
const check = Platform.OS === 'android' && version ? updateChecker(version, fetch, Date.now, 8500, supportedCpuArchitectures) : null;

export function useUpdateChip() {
  const { lang, colors, s } = useUI();
  const { width, fontScale } = useResponsive();
  const t = strings[lang];
  const [update, show] = useState<Update | null>(null);
  const [busy, flag] = useState(false);
  useEffect(() => {
    if (!check) return;
    let mounted = true;
    const refresh = () => {
      if (AppState.currentState !== 'background') {
        void check().then(result => { if (mounted) show(result); }).catch(() => {});
      }
    };
    refresh();
    const timer = setInterval(refresh, 15 * 60 * 1000);
    const state = AppState.addEventListener('change', status => { if (status === 'active') refresh(); });
    return () => { mounted = false; clearInterval(timer); state.remove(); };
  }, []);
  if (!check) return null;
  async function manual() {
    if (!check) return;
    flag(true);
    try {
      const result = await check(true);
      show(result);
      if (!result) return Alert.toast('Wmind ' + version + ' · ' + t.current);
      Alert.alert(lang === 'zh' ? '升级到 Wmind ' + result.version + '？' : 'Update to Wmind ' + result.version + '?',
        lang === 'zh' ? '当前版本 ' + version + '。将使用浏览器从 GitHub 下载安装包，安装前仍需你确认。'
          : 'Current version: ' + version + '. Download from GitHub in your browser. Installation still requires your confirmation.', [
          { text: t.later, style: 'cancel' },
          { text: t.download, onPress: () => { void Linking.openURL(result.url).catch(() => Alert.alert(t.noDownload)); } },
        ]);
    } catch { Alert.alert(t.checkFailed, t.network); }
    finally { flag(false); }
  }
  const label = busy ? t.checking : update ? t.update + ' ' + update.version : t.checkUpdates;
  const expanded = width / Math.max(fontScale, 1) >= 460;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ busy, disabled: busy }}
    disabled={busy} onPress={manual} style={({ pressed }) => [s.row, { minWidth: 44, minHeight: 44, gap: 7,
      justifyContent: 'center', paddingHorizontal: expanded ? 14 : 0, borderRadius: 24,
      backgroundColor: pressed ? colors.pressed : update ? colors.tint : 'transparent' }]}>
    <Feather name={update ? 'download-cloud' : 'refresh-cw'} color={update ? colors.accent : colors.ink} size={20} />
    {expanded && <Text style={[s.label, { color: update ? colors.accent : colors.dim }]}>{label}</Text>}
    {!expanded && update && <View style={{ position: 'absolute', right: 5, top: 6, width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent }} />}
  </Pressable>;
}
