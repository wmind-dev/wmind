import { type ComponentRef, type ReactNode, type Ref, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Image, Linking, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { supportedCpuArchitectures } from 'expo-device';
import { nativeApplicationVersion } from 'expo-application';
import Feather from '@expo/vector-icons/Feather';
import { AISettings } from './ai/AISettings';
import { BrandingLoader } from './BrandingLoader';
import { BrandButton, Button, GlassAlert, Panel, useUI, type Icon } from './ui';
import { strings } from './strings';
import { languageOptions, themeOptions } from './appearance';
import { updateChecker, type Update } from './updates';
import { InvalidUpdate } from './updateDownload';
import { downloadUpdate, installer, updaterReady } from './updateNative';

const version = nativeApplicationVersion;
const check = Platform.OS === 'android' && version ? updateChecker(version, fetch, Date.now, 8500, supportedCpuArchitectures) : null;

// Keep checks alive while editing. The settings sheet, unlike the check, is scoped to the library.
export function useAppUpdate() {
  const [update, show] = useState<Update | null>(null);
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
  return { update, show };
}

function Row({ icon, title, detail, action, testID, expanded }: {
  icon: Icon; title: string; detail?: string; action: () => void; testID: string; expanded?: boolean;
}) {
  const { s, colors } = useUI();
  return <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ expanded }}
    accessibilityLabel={[title, detail].filter(Boolean).join(', ')} onPress={action}
    style={({ pressed }) => [s.row, { backgroundColor: pressed ? colors.pressed : colors.field,
      borderRadius: 18, minHeight: 50, gap: 12, paddingHorizontal: 14, paddingVertical: 10 }]}>
    <Feather name={icon} color={colors.accent} size={20} />
    <Text style={[s.body, { flex: 1 }]}>{title}</Text>
    {!!detail && <Text style={[s.label, { color: colors.accent, flexShrink: 1 }]}>{detail}</Text>}
    <Feather name={expanded === undefined ? 'chevron-right' : expanded ? 'chevron-up' : 'chevron-down'}
      color={colors.dim} size={18} />
  </Pressable>;
}

export function SettingsButton({ update, open, trigger }: { update: Update | null; open: () => void; trigger: Ref<ComponentRef<typeof View>> }) {
  const { lang, colors } = useUI();
  const t = strings[lang];
  return <View>
    <Button buttonRef={trigger} testID="settings" label={update ? t.settings + ' · ' + t.available + ' ' + update.version : t.settings}
      icon="settings" action={open} />
    {update && <View pointerEvents="none" testID="settings-update-dot" style={{ position: 'absolute', right: 5,
      top: 5, width: 10, height: 10, borderRadius: 5, backgroundColor: '#f02b32', borderColor: colors.card, borderWidth: 1 }} />}
  </View>;
}

function SettingsPage({ title, back, backLabel, testID, children }: {
  title: string; back: () => void; backLabel: string; testID: string; children: ReactNode;
}) {
  const { s } = useUI();
  const heading = useRef<ComponentRef<typeof Text>>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (heading.current) AccessibilityInfo.sendAccessibilityEvent(heading.current, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, [testID]);
  return <View testID={testID} style={s.page} onAccessibilityEscape={back}>
    <View style={[s.row, { padding: 8, gap: 6, width: '100%', maxWidth: 680, alignSelf: 'center' }]}>
      <Button testID={testID + '-back'} icon="chevron-left" label={backLabel} action={back} />
      <Text ref={heading} accessibilityRole="header" style={[s.h2, { flex: 1 }]}>{title}</Text>
    </View>
    <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ alignSelf: 'center', width: '100%', maxWidth: 680, padding: 16, gap: 10 }}>
      {children}
    </ScrollView>
  </View>;
}

export function AboutScreen({ back }: { back: () => void }) {
  const { s, lang, colors } = useUI();
  const t = strings[lang];
  const links = [
    { id: 'github', label: t.projectLink, url: 'https://github.com/wmind-dev/wmind', icon: 'github' },
    { id: 'website', label: t.siteLink, url: 'https://wmind-dev.github.io/', icon: 'globe' },
  ] as const;
  return <SettingsPage title={t.about} back={back} backLabel={t.aboutBack} testID="about-page">
    <View style={[s.card, { gap: 10, alignItems: 'center' }]}>
      <Image accessible={false} source={require('../assets/icon.png')} style={{ width: 64, height: 64, borderRadius: 20 }} />
      <Text style={s.body} testID="about-version">{t.installed} · {version ? 'Wmind ' + version : '—'}</Text>
      <Text style={[s.small, { textAlign: 'center' }]}>{t.aboutText}</Text>
    </View>
    {links.map(link => <Pressable key={link.id} testID={'about-' + link.id} accessibilityRole="link"
      accessibilityLabel={link.label} onPress={() => void Linking.openURL(link.url).catch(() => GlassAlert.toast(t.linkFailed))}
      style={({ pressed }) => [s.row, s.card, { minHeight: 52, gap: 10, backgroundColor: pressed ? colors.pressed : colors.card }]}>
      <Feather name={link.icon} color={colors.accent} size={20} />
      <Text style={[s.body, { flex: 1 }]}>{link.label}</Text>
      <Feather name="external-link" color={colors.dim} size={17} />
    </Pressable>)}
  </SettingsPage>;
}

export function SettingsScreen({ update, show, back, about }: {
  update: Update | null; show: (next: Update | null) => void; back: () => void; about: () => void;
}) {
  const { lang, mode, setMode, colors, s, theme, setTheme } = useUI();
  const [themeOpen, showTheme] = useState(false);
  const [language, showLanguage] = useState(false);
  const [ai, showAI] = useState(false);
  const t = strings[lang];
  const [expanded, expand] = useState(false);
  const [release, presentRelease] = useState<Update | null>(null);
  const [releaseVisible, showRelease] = useState(false);
  function openRelease(result: Update) {
    presentRelease(result);
    showRelease(true);
  }
  const closeRelease = () => showRelease(false);
  const finishRelease = () => { presentRelease(null); showRelease(false); };
  const ready = useMemo(() => (expanded || !!release) && updaterReady(), [expanded, release]);
  const [status, setStatus] = useState<'idle' | 'checking' | 'current' | 'failed'>('idle');
  const changed = update ? t.available + ' ' + update.version : '';
  async function manual() {
    if (!check || status === 'checking') return;
    setStatus('checking');
    try {
      const result = await check(true);
      show(result);
      if (result) openRelease(result);
      setStatus(result ? 'idle' : 'current');
    } catch { setStatus('failed'); }
  }

  return <SettingsPage title={t.settings} back={back} backLabel={t.back} testID="settings-page">
      <Row testID="language-settings" title={t.language} icon="globe" detail={t[mode]} expanded={language}
        action={() => { showLanguage(!language); showTheme(false); expand(false); }} />
      {language && <View style={[s.card, { gap: 6 }]}>
        {languageOptions.map(option => <Pressable key={option} testID={'language-' + option} accessibilityRole="radio"
          accessibilityState={{ checked: mode === option }} accessibilityLabel={t[option]}
          style={({ pressed }) => [s.row, { minHeight: 48, paddingHorizontal: 16, borderRadius: 18,
            backgroundColor: pressed ? colors.pressed : mode === option ? colors.tint : colors.field }]}
          onPress={() => { showLanguage(false); setMode(option); }}>
          <Text style={[s.body, { flex: 1, color: mode === option ? colors.accent : colors.ink }]}>{t[option]}</Text>
          {mode === option && <Feather name="check" color={colors.accent} size={20} />}
        </Pressable>)}
      </View>}
      <Row testID="theme-settings" title={t.theme} icon="sun" detail={theme === 'system' ? t.systemTheme : t[theme]}
        expanded={themeOpen} action={() => { showTheme(!themeOpen); showLanguage(false); expand(false); }} />
      {themeOpen && <View style={[s.card, { gap: 4 }]} accessibilityRole="radiogroup">
        {themeOptions.map(option => <Pressable key={option} testID={'theme-' + option} accessibilityRole="radio"
          accessibilityState={{ checked: option === theme }}
          style={({ pressed }) => [s.row, { minHeight: 48, paddingHorizontal: 14, borderRadius: 16,
            backgroundColor: pressed ? colors.pressed : option === theme ? colors.tint : colors.card }]}
          onPress={() => { setTheme(option); showTheme(false); }}>
          <Text style={[s.body, { flex: 1, color: theme === option ? colors.accent : colors.ink }]}>
            {option === 'system' ? t.systemTheme : t[option]}
          </Text>
          {theme === option && <Feather name="check" size={19} color={colors.accent} />}
        </Pressable>)}
      </View>}
      <Row testID="settings-ai" title={t.aiSettings} icon="zap"
        action={() => showAI(true)} />
      <Row testID="settings-update" title={t.software} icon="download-cloud" detail={changed}
        expanded={expanded} action={() => {
          showLanguage(false); showTheme(false);
          if (update) openRelease(update);
          else expand(!expanded);
        }} />
      {expanded && <View style={[s.card, { gap: 12 }]}>
        <View style={[s.row, { gap: 8 }]}>
          <Text testID="update-version" style={[s.small, { flex: 1 }]}>{t.installed} · Wmind {version ?? '—'}</Text>
          {!!check && <Pressable testID="update-check" accessibilityRole="button" disabled={status === 'checking'}
            accessibilityState={{ busy: status === 'checking' }} onPress={manual}
            style={[s.row, { minHeight: 44, gap: 6, flexShrink: 1 }]}>
            {status === 'checking' && <BrandingLoader size="inline" decorative />}
            <Text style={[s.body, { color: colors.accent, flexShrink: 1 }]}>{status === 'checking' ? t.checking : t.checkUpdates}</Text>
          </Pressable>}
        </View>
        {(!check || !ready) && <Text testID="update-unavailable" style={s.small}>{Platform.OS === 'ios' ? t.iosUpdate : t.noUpdater}</Text>}
        {status === 'failed' && <Text accessibilityRole="alert" style={[s.small, { color: colors.red }]}>{t.checkFailed}</Text>}
        {!update && status === 'current' && <Text accessibilityLiveRegion="polite" style={s.body}>{t.current}</Text>}
      </View>}
      <Row testID="settings-about" title={t.about} icon="info" action={about} />
      {release && <Panel title={t.available + ' · ' + release.version}
        visible={releaseVisible} close={finishRelease} onDismiss={finishRelease}>
        <Release key={[release.url, release.digest, release.size].join(':')} update={release} ready={ready} close={closeRelease} />
      </Panel>}
      {ai && <AISettings close={() => showAI(false)} />}
  </SettingsPage>;
}

type Notice = 'failedDownload' | 'failedCheck' | 'invalidPackage' | 'cannotInstall' | 'installPermission' | 'resumeInstall';

function Release({ update, ready, close }: { update: Update; ready: boolean; close: () => void }) {
  const { lang, s, colors } = useUI();
  const t = strings[lang];
  const [notice, explain] = useState<Notice>();
  const [digest, remember] = useState<string>();
  const [progress, report] = useState<number>();
  const [busy, wait] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); }, []);

  async function run() {
    if (!ready || !installer || active.current) return;
    const operation = active.current = new AbortController();
    const { signal } = operation;
    wait(true);
    let hash = digest;
    try {
      if (notice === 'installPermission') {
        await installer.openPermission();
        explain('resumeInstall');
        return;
      }
      explain(undefined);
      if (!hash) {
        report(0);
        hash = await downloadUpdate(update, signal, bytes => {
          if (!signal.aborted) report(Math.floor(bytes * 100 / update.size));
        });
        if (signal.aborted) return;
        remember(hash);
      }
      report(undefined);
      // A delayed transfer must never open the installer over another app.
      if (signal.aborted || AppState.currentState !== 'active') return;
      const result = await installer.install(update.name, hash);
      if (result === 'permission') explain('installPermission');
      else if (result === 'unavailable') explain('cannotInstall');
      else if (result === 'invalid') {
        remember(undefined);
        explain('invalidPackage');
      }
    } catch (error) {
      if (!signal.aborted) explain(hash ? 'cannotInstall' : error instanceof InvalidUpdate ? 'failedCheck' : 'failedDownload');
    } finally {
      active.current = null;
      report(undefined);
      wait(false);
    }
  }

  const error = notice && notice !== 'installPermission' && notice !== 'resumeInstall';
  const label = notice === 'installPermission' ? t.allowInstall : digest ? t.install :
    t.downloadInstall + ' · ' + (update.size / 1048576).toFixed(1) + ' MB';
  return <>
    <Text style={s.small}>{update.notes.replace(/^#{1,6} +/gm, '').replace(/^[-*] +/gm, '• ') || t.noNotes}</Text>
    {notice && <Text accessibilityLiveRegion="polite" style={[s.small, error && { color: colors.red }]}>{t[notice]}</Text>}
    {!ready ? null : !update.manifest
      ? <Text style={[s.small, { color: colors.red }]}>{t.noChecksum}</Text>
      : progress !== undefined ? <View style={[s.row, { gap: 8 }]}>
        <View style={{ flex: 1, gap: 6 }} accessibilityRole="progressbar"
          accessibilityLabel={t.downloading} accessibilityValue={{ min: 0, max: 100, now: progress }}>
          <Text style={s.small}>{progress === 100 ? t.verifying : t.downloading + ' ' + progress + '%'}</Text>
          <View style={{ height: 5, backgroundColor: colors.field, borderRadius: 3 }}>
            <View style={{ height: 5, width: `${progress}%`, backgroundColor: colors.accent, borderRadius: 3 }} />
          </View>
        </View>
        <Button testID="update-cancel" icon="x-circle" label={t.cancel} action={() => active.current?.abort()} />
      </View> : busy ? <BrandingLoader size="small" label={t.verifying} /> :
        <BrandButton testID="update-install" label={label} icon={digest ? 'package' : 'download'} action={run} />}
    {!busy && <Pressable testID="update-dismiss" accessibilityRole="button" accessibilityLabel={t.cancel} onPress={close}
      style={[s.row, { justifyContent: 'center', minHeight: 44 }]}>
      <Text style={s.body}>{t.cancel}</Text>
    </Pressable>}
  </>;
}
