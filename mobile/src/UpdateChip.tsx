import { useEffect, useState } from 'react';
import { Alert, AppState, Linking, Platform, Pressable, Text } from 'react-native';
import { supportedCpuArchitectures } from 'expo-device';
import { nativeApplicationVersion } from 'expo-application';
import { updateChecker, type Update } from './updates';
import { dim, s, teal } from './ui';

const version = nativeApplicationVersion;
const check = Platform.OS === 'android' && version ? updateChecker(version, fetch, Date.now, 8500, supportedCpuArchitectures) : null;

export function useUpdateChip() {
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
      if (!result) return Alert.alert('Wmind ' + version, '未找到更新的正式安卓安装包。');
      Alert.alert('升级到 Wmind ' + result.version + '？',
        '当前版本 ' + version + '。将使用浏览器从 GitHub 下载安装包，安装前仍需你确认。', [
          { text: '暂不更新', style: 'cancel' },
          { text: '下载 APK', onPress: () => { void Linking.openURL(result.url).catch(() => Alert.alert('无法打开下载链接')); } },
        ]);
    } catch { Alert.alert('暂时无法检查更新', '请检查网络连接，稍后重试。'); }
    finally { flag(false); }
  }
  return <Pressable accessibilityRole="button" accessibilityLabel="检查更新" disabled={busy} onPress={manual}
    style={{ padding: 9, borderRadius: 16, backgroundColor: update ? '#dcf4e9' : '#e8edf3' }}>
    <Text style={[s.label, { color: update ? teal : dim }]}>
      {busy ? '检查中' : update ? '升级 ' + update.version : '检查更新'}
    </Text>
  </Pressable>;
}
