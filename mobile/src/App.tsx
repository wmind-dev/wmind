import { Component, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, Linking, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { openDatabaseSync } from 'expo-sqlite';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { LibraryScreen } from './Library';
import { useUpdateChip } from './UpdateChip';
import { Editor } from './Editor';
import { openLibrary, type Session } from './library';
import { loadFile, message, share } from './files';
import { Button, s, teal } from './ui';

class Boundary extends Component<{ children: ReactNode; recover?: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <View style={[s.section, { flex: 1, justifyContent: 'center' }]}>
      <Text style={s.h2}>无法显示内容</Text>
      <Text style={s.body}>请检查设备存储空间，或在桌面版检查原文件。</Text>
      {this.props.recover && <Button label="返回文件库" icon="arrow-left" action={this.props.recover} />}
    </View>;
  }
}

function Workspace() {
  const update = useUpdateChip();
  const [library] = useState(() => openLibrary(openDatabaseSync('wmind.db')));
  const [list, refresh] = useState(() => library.list());
  const [session, setSession] = useState<Session>();
  const current = useRef<Session | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const loading = useRef(false);
  const protect = useCallback((work: () => void) => {
    try { work(); } catch (e) { Alert.alert('操作未完成', message(e)); }
  }, []);
  const switchTo = useCallback((next?: Session) => {
    current.current?.close();
    setSession(next);
    current.current = next;
    if (!next) protect(() => refresh(library.list()));
  }, [library, protect]);

  const back = useCallback(() => {
    const active = current.current;
    if (!active) return false;
    const { save, doc } = active.store.getState();
    if (save.status !== 'error' || active.save()) switchTo();
    else Alert.alert('更改尚未保存', '建议先导出文件，返回将丢失未保存的更改。', [
      { text: '继续编辑', style: 'cancel' },
      { text: '先导出', onPress: () => { void share(doc).catch(e => Alert.alert('导出失败', message(e))); } },
      { text: '放弃更改', style: 'destructive', onPress: () => switchTo() },
    ]);
    return true;
  }, [switchTo]);

  const load = useCallback(async (uri?: string) => {
    if (loading.current || (uri && !/^(content|file):\/\//i.test(uri))) return;
    loading.current = true;
    setBusy(true);
    try {
      const result = await loadFile(uri);
      if (!result) return;
      const accept = () => protect(() => {
        if (current.current?.store.getState().save.status === 'error')
          throw Error('当前文件尚未保存，请先导出或保存，再导入。');
        switchTo(library.edit(library.insert(result.document)));
      });
      if (uri || result.warnings.length) {
        const details = result.warnings.slice(0, 4).join('\n');
        Alert.alert('作为本地副本导入？', [result.document.title, details, '不会修改原文件。'].filter(Boolean).join('\n\n'),
          [{ text: '取消', style: 'cancel' }, { text: '导入', onPress: accept }]);
      } else accept();
    } catch (e) {
      Alert.alert('导入失败', message(e));
    } finally {
      loading.current = false;
      setBusy(false);
    }
  }, [library, protect, switchTo]);

  useEffect(() => {
    const hardware = BackHandler.addEventListener('hardwareBackPress', back);
    const links = Linking.addEventListener('url', event => { void load(event.url); });
    void Linking.getInitialURL().then(uri => { if (uri) void load(uri); }).catch(() => {});
    return () => { links.remove(); hardware.remove(); current.current?.close(); };
  }, [back, load]);

  return <SafeAreaView style={s.page}>
    {session ? <Boundary key={session.key} recover={back}><Editor session={session} back={back} /></Boundary>
      : <LibraryScreen update={update} list={list} load={() => void load()}
          create={doc => protect(() => switchTo(library.edit(library.insert(doc))))}
          open={key => protect(() => switchTo(library.edit(key)))}
          remove={entry => protect(() => { library.remove(entry); refresh(library.list()); })} />}
    {busy && <View style={{ position: 'absolute', inset: 0, justifyContent: 'center', backgroundColor: '#ffffffa0' }}>
      <ActivityIndicator size="large" color={teal} />
    </View>}
  </SafeAreaView>;
}

export default function App() {
  return <GestureHandlerRootView style={{ flex: 1 }}>
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Boundary><Workspace /></Boundary>
    </SafeAreaProvider>
  </GestureHandlerRootView>;
}
