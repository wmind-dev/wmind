import type { WmindDocument } from '@/editor/model/types';
import { type ComponentRef, useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { AccessibilityInfo, BackHandler, Linking, View, useWindowDimensions } from 'react-native';
import { openDatabaseSync } from 'expo-sqlite';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AccountButton, CloudProvider, CloudScreen, SynchronizationButton } from './Cloud';
import type { CloudRoute } from './cloud/route';
import { LibraryScreen } from './Library';
import { AboutScreen, SettingsButton, SettingsScreen, useAppUpdate } from './UpdateChip';
import { Editor } from './Editor';
import { insertAndOpenCopy, openLibrary, type Session } from './library';
import { loadFile, message, share } from './files';
import { cloudStrings } from './cloudStrings';
import { strings } from './strings';
import { BrandingLoader } from './BrandingLoader';
import { UIProvider, useUI, GlassAlert as Alert } from './ui';

import { Boundary } from './Boundary';
import { libraryStep } from './diagnostics';

function Workspace() {
  const { s, lang } = useUI();
  const t = strings[lang];
  const updates = useAppUpdate();
  const window = useWindowDimensions();
  const [page, setPage] = useState<'home' | 'settings' | 'about' | CloudRoute>('home');
  const priorPage = useRef(page);
  const settingsTrigger = useRef<ComponentRef<typeof View>>(null);
  const sharesTrigger = useRef<ComponentRef<typeof View>>(null);
  const accountTrigger = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    const previous = priorPage.current;
    priorPage.current = page;
    if (page !== 'home' || previous === 'home') return;
    const ref = typeof previous !== 'object' ? settingsTrigger
      : previous.kind === 'account' ? accountTrigger : previous.kind === 'myShares' ? sharesTrigger : undefined;
    if (!ref) return;
    const frame = requestAnimationFrame(() => {
      if (ref.current) AccessibilityInfo.sendAccessibilityEvent(ref.current, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, [page]);
  const [library] = useState(() => libraryStep('db-open', () => openLibrary(openDatabaseSync('wmind.db'))));
  const [list, refresh] = useState(() => libraryStep('db-read', library.list));
  const [session, setSession] = useState<Session>();
  const current = useRef<Session | undefined>(undefined);
  const [busy, setBusy] = useState<'importing' | 'openMap' | null>(null);
  const loading = useRef(false);
  const protect = useCallback((work: () => void) => {
    try { work(); } catch (e) { Alert.alert(t.operation, message(e, lang)); }
  }, [lang, t]);
  const switchTo = useCallback((next?: Session) => {
    current.current?.close();
    setSession(next);
    setPage('home');
    current.current = next;
    if (!next) protect(() => refresh(library.list()));
  }, [library, protect]);

  const back = useCallback(() => {
    const active = current.current;
    if (!active) return false;
    const { save, doc } = active.store.getState();
    if (save.status !== 'error' || active.save()) switchTo();
    else Alert.alert(t.unsaved, t.leaveText, [
      { text: t.keepEditing, style: 'cancel' },
      { text: t.exportFirst, onPress: () => { void share(doc, lang).catch(e => Alert.alert(t.exportFailed, message(e, lang))); } },
      { text: t.discard, style: 'destructive', onPress: () => switchTo() },
    ]);
    return true;
  }, [lang, t, switchTo]);

  const load = useCallback(async (uri?: string) => {
    if (loading.current || (uri && !/^(content|file):\/\//i.test(uri))) return;
    loading.current = true;
    setBusy('importing');
    try {
      const result = await loadFile(uri, lang);
      if (!result) return;
      const accept = () => protect(() => {
        if (current.current?.store.getState().save.status === 'error')
          throw Error('saveFirst');
        switchTo(library.edit(library.insert(result.document)));
      });
      if (uri || result.warnings.length) {
        const details = result.warnings.slice(0, 4).join('\n');
        Alert.alert(t.asCopy, [result.document.title, details, t.unchanged].filter(Boolean).join('\n\n'),
          [{ text: t.cancel, style: 'cancel' }, { text: t.accept, onPress: accept }]);
      } else accept();
    } catch (e) {
      Alert.alert(t.importFailed, message(e, lang));
    } finally {
      loading.current = false;
      setBusy(null);
    }
  }, [lang, t, library, protect, switchTo]);

  // Rebind language-dependent callbacks without reopening the initial file or closing the live store.
  const onBack = useEffectEvent(() => {
    if (page === 'about') { setPage('settings'); return true; }
    if (page === 'settings') { setPage('home'); return true; }
    if (typeof page === 'object') { setPage('home'); return true; } // Fallback if the child is not initialized.
    return back();
  });
  const onOpen = useEffectEvent(load);
  useEffect(() => {
    let live = true;
    const hardware = BackHandler.addEventListener('hardwareBackPress', onBack);
    const links = Linking.addEventListener('url', event => { void onOpen(event.url); });
    void Linking.getInitialURL().then(uri => { if (live && uri) void onOpen(uri); }).catch(() => {});
    return () => { live = false; links.remove(); hardware.remove(); current.current?.close(); };
  }, []);

  function create(doc: WmindDocument) {
    const result = insertAndOpenCopy(doc, library.insert, key => switchTo(library.edit(key)));
    if (!result.saved) {
      Alert.alert(t.operation, message(result.error, lang));
      return false;
    }
    if (result.openFailure) {
      // The committed copy is already there. Refresh instead of asking the user to save again.
      try { refresh(library.list()); } catch { /* A later library refresh can still recover the saved map. */ }
      Alert.alert(t.operation, cloudStrings[lang].savedButNotOpened + '\n' + message(result.openFailure.error, lang));
    }
    return true;
  }

  function open(key: string, stillAllowed?: () => boolean) {
    if (loading.current) return;
    loading.current = true;
    setBusy('openMap');
    requestAnimationFrame(() => {
      try { protect(() => { if (!stillAllowed || stillAllowed()) switchTo(library.edit(key)); }); }
      finally { loading.current = false; setBusy(null); }
    });
  }

  return <CloudProvider sharesTrigger={sharesTrigger} library={library} refresh={() => refresh(library.list())} go={setPage}>
    <SafeAreaView style={s.page} edges={session ? undefined : ['left', 'right', 'bottom']}>
      {session ? <Boundary area="editor" key={session.key} recover={back}><Editor session={session} back={back} /></Boundary>
        : <View collapsable={false} style={[s.page, page !== 'home' && {
          // Android automation/highlight can still expose clipped descendants beneath an opaque
          // overlay. Move this retained page off-window without relaying out its FlatList.
          opacity: 0, transform: [{ translateX: -2 * window.width }],
        }]} pointerEvents={page === 'home' ? 'auto' : 'none'}
          accessibilityElementsHidden={page !== 'home'} importantForAccessibility={page === 'home' ? 'auto' : 'no-hide-descendants'}>
          <LibraryScreen active={page === 'home'} account={<AccountButton trigger={accountTrigger} />} sync={entry => <SynchronizationButton entry={entry} />}
            update={<SettingsButton trigger={settingsTrigger} update={updates.update} open={() => setPage('settings')} />} list={list} load={() => void load()} preview={library.preview} searchContent={library.searchContent}
            create={create}
            open={open}
            rename={(entry, title) => protect(() => { library.rename(entry, title); refresh(library.list()); })}
            shareCopy={entry => protect(() => {
              if (loading.current) return;
              const doc = library.snapshot(entry);
              loading.current = true;
              void share(doc, lang).catch(e => Alert.alert(t.exportFailed, message(e, lang)))
                .finally(() => { loading.current = false; });
            })}
            remove={entry => protect(() => { library.remove(entry); refresh(library.list()); })} />
        </View>}
      {!session && page !== 'home' && <View style={{ position: 'absolute', inset: 0 }}>
        <SafeAreaView style={s.page} edges={['top']}>
          {typeof page === 'object' ? <CloudScreen route={page} navigate={setPage} openMap={open} />
            : page === 'about' ? <AboutScreen back={() => setPage('settings')} />
            : <SettingsScreen {...updates} back={() => setPage('home')} about={() => setPage('about')} />}
        </SafeAreaView>
      </View>}
      {busy && <View style={{ position: 'absolute', inset: 0, justifyContent: 'center', alignItems: 'center' }}>
        <View style={[s.glass, { padding: 22 }]}><BrandingLoader label={t[busy]} /></View>
      </View>}
    </SafeAreaView>
  </CloudProvider>;
}

// Give native UI one frame before synchronous SQLite setup, without an arbitrary splash delay.
function Launch() {
  const [ready, setReady] = useState(false);
  const { s, lang } = useUI();
  useEffect(() => {
    const frame = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return ready ? <Workspace /> : <SafeAreaView style={[s.page, { alignItems: 'center', justifyContent: 'center' }]}>
    <BrandingLoader label={strings[lang].openLibrary} />
  </SafeAreaView>;
}

export default function App() {
  return <GestureHandlerRootView style={{ flex: 1 }}>
    <SafeAreaProvider>
      <UIProvider>
        <Boundary area="library"><Launch /></Boundary>
      </UIProvider>
    </SafeAreaProvider>
  </GestureHandlerRootView>;
}
