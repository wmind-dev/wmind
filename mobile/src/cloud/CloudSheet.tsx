import type { InlineGuard } from '../ai/settingsInline';
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from 'react';
import { BackHandler, Keyboard, Linking, Pressable, Share, Switch, Text, TextInput, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import type { WmindDocument } from '@/editor/model/types';
import { AIPreview } from '../ai/Preview';
import { promptLimit } from '../ai/document';
import { ServerSettings } from '../ai/ServerSettings';
import { saveSiteAI } from '../ai/server';
import { BrandingLoader } from '../BrandingLoader';
import { cloudStrings } from '../cloudStrings';
import type { Entry, Library } from '../library';
import { BrandButton, Button, GlassAlert, Panel, useUI, type Icon } from '../ui';
import { CloudClient, CloudError, ensure, type ErrorCode } from './client';
import type { AutoState } from './auto';
import { syncSummary } from './syncSummary';
import { CloudPageFrame } from './CloudPageFrame';
import { type CloudMap, type Conflict, type Decision, type Outcome, pageSize, type Sync } from './sync';
import {
  createLink, devices, generate, links, restoreMap, revokeDevice, revokeLink, security, trash,
  type ShareLink, type ShareSettings,
} from './actions';

type Page = 'account' | 'recent' | 'sync' | 'maps' | 'devices' | 'links' | 'newLink' | 'trash' | 'ai' | 'aiSettings';
export type AIEntry = { aiEntry: 'ai' | 'aiSettings'; create?: (doc: WmindDocument) => boolean };
type Props = Partial<AIEntry> & {
  client: CloudClient; sync: Sync; library: Library; initial?: Entry; refresh: () => void; close: () => void;
  inlineGuard?: InlineGuard;
  automatic: AutoState; syncNow: () => void;
  openSharePage?: (entry: Entry) => void; standalone?: 'share' | 'account';
};
type TextKey = keyof typeof cloudStrings.en;

function Line({ icon, label, detail, action, danger, disabled, testID }: {
  icon: Icon; label: string; detail?: string; action: () => void; danger?: boolean; disabled?: boolean; testID?: string;
}) {
  const { s, colors } = useUI();
  return <Pressable testID={testID} disabled={disabled} accessibilityRole="button" accessibilityLabel={[label, detail].filter(Boolean).join(', ')}
    accessibilityState={{ disabled }} onPress={action} style={({ pressed }) => [s.row, { paddingHorizontal: 14, paddingVertical: 10,
      minHeight: 48, borderRadius: 18, gap: 12, backgroundColor: pressed ? colors.pressed : colors.field }]}>
    <Feather name={icon} size={20} color={danger ? colors.red : colors.accent} />
    <View style={{ flex: 1 }}>
      <Text style={[s.body, { color: danger ? colors.red : colors.ink }]}>{label}</Text>
      {!!detail && <Text style={s.small}>{detail}</Text>}
    </View>
    {!disabled && <Feather name="chevron-right" size={18} color={colors.dim} />}
  </Pressable>;
}

export function CloudSheet({ library, client, sync, initial, refresh, close, aiEntry, create, automatic, syncNow, openSharePage, standalone, inlineGuard }: Props) {
  const { s, colors, lang } = useUI();
  const t = cloudStrings[lang];
  const hint = client.loginHint();
  const [server, setServer] = useState(client.identity()?.server ?? hint?.server ?? '');
  const [name, setName] = useState(hint?.identifier ?? '');
  const [rememberPassword, setRememberPassword] = useState(!!hint?.hasPassword);
  const [useSaved, setUseSaved] = useState(!!hint?.hasPassword);
  const saved = useSaved && rememberPassword && hint?.hasPassword && hint.server === server && hint.identifier === name;
  const [pass, setPass] = useState('');
  const [code, setCode] = useState('');
  const [accountStack, setAccountStack] = useState<Page[]>(standalone === 'account' && initial ? ['account'] : []);
  const [page, setPage] = useState<Page>(standalone === 'share' ? 'links' : aiEntry ?? (initial ? 'sync' : 'account'));
  const [entry, setEntry] = useState(initial);
  const [conflict, setConflict] = useState<Conflict>();
  const [items, setItems] = useState<CloudMap[]>([]);
  const [deleted, setDeleted] = useState<Awaited<ReturnType<typeof trash>>>([]);
  const [sessions, setSessions] = useState<Awaited<ReturnType<typeof devices>>>([]);
  const [factor, setFactor] = useState<Awaited<ReturnType<typeof security>>>();
  const [shares, setShares] = useState<ShareLink[]>([]);
  const [sharesLoaded, setSharesLoaded] = useState(false);
  const [leavingFor, setLeavingFor] = useState<Entry>();
  const [settings, setSettings] = useState<ShareSettings>({ password: '', expiresInDays: 7, allowDownload: false, showNotes: false });
  const [aiRevision, setAIRevision] = useState(0);
  const [prompt, setPrompt] = useState('');
  const [preview, setPreview] = useState<WmindDocument>();
  const [number, setNumber] = useState(1);
  const [error, setError] = useState<ErrorCode>();
  const [success, setSuccess] = useState<TextKey>();
  const [busy, setBusy] = useState<'request' | 'account'>();
  const lock = useRef(false);
  useEffect(() => {
    if (!inlineGuard) return;
    inlineGuard.current = () => !lock.current;
    return () => { inlineGuard.current = null; client.cancelVerification(); };
  }, [inlineGuard, client]);
  const user = client.identity();
  const locale = lang === 'zh' ? 'zh-CN' : 'en-US';
  const date = (time: string | number) => new Date(time).toLocaleString(locale);
  const clearMessages = () => { setError(undefined); setSuccess(undefined); };
  function navigate(to: Page, record = true) {
    if (standalone === 'account' && record && page !== to) setAccountStack(stack => [...stack, page]);
    clearMessages();
    setConflict(undefined);
    setSettings({ password: '', expiresInDays: 7, allowDownload: false, showNotes: false });
    if (to !== 'ai') { setPrompt(''); setPreview(undefined); }
    setPage(to);
  }
  function leave() {
    client.cancelVerification();
    close();
  }
  function run(task: () => Promise<void>, auth = false) {
    if (lock.current) return;
    Keyboard.dismiss();
    lock.current = true;
    clearMessages();
    setBusy(auth ? 'account' : 'request');
    void Promise.resolve().then(task).catch(e => {
      setError(e instanceof CloudError ? e.code : 'saveFailed');
      if (e instanceof CloudError && e.code === 'changed') setConflict(undefined);
      if (!client.identity()) {
        // Do not render cached data from a previous account after remote revocation.
        setPage(aiEntry ?? 'account'); setAccountStack([]); setEntry(undefined); setSessions([]); setShares([]);
        setItems([]); setDeleted([]); setFactor(undefined); setPrompt(''); setPreview(undefined);
        setSettings(value => ({ ...value, password: '' }));
      }
    }).finally(() => {
      lock.current = false;
      setBusy(undefined);
      try {
        refresh();
        const latest = library.list();
        setEntry(previous => previous && latest.find(row => row.key === previous.key));
      } catch { setError('saveFailed'); }
    });
  }
  function confirm(title: string, text: string, action: () => void, destructive = false) {
    Keyboard.dismiss();
    const generation = client.generation;
    GlassAlert.alert(title, text, [{ text: t.cancel, style: 'cancel' },
      { text: title, onPress: () => { if (client.generation === generation) action(); },
        style: destructive ? 'destructive' : 'default' }]);
  }
  function card(children: ReactNode, id?: string) {
    return <View key={id} style={[s.card, { gap: 6 }]}>{children}</View>;
  }
  function field(label: string, value: string, set: (v: string) => void, kind?: 'secret' | 'url' | 'long' | 'code') {
    const multi = kind === 'long';
    return <TextInput style={[s.input, multi && { minHeight: 100, maxHeight: 200, textAlignVertical: 'top' }]}
      multiline={multi} maxLength={multi ? promptLimit : 500} autoComplete="off" importantForAutofill="no"
      autoCapitalize="none" autoCorrect={false} keyboardType={kind === 'url' ? 'url' : 'default'}
      secureTextEntry={kind === 'secret' || kind === 'code'} placeholder={label} accessibilityLabel={label}
      placeholderTextColor={colors.dim} selectionColor={colors.accent} value={value} onChangeText={set} />;
  }
  function doLogin() {
    if (client.verifying) {
      setCode('');
      run(async () => { await client.verify(code); setSuccess('signedIn'); }, true);
    } else {
      setPass('');
      run(async () => {
        await client.login(server, name, saved ? undefined : pass, rememberPassword);
        if (!client.verifying) setSuccess('signedIn');
      }, true);
    }
  }
  function changeIdentity(set: (value: string) => void, value: string) {
    setPass(''); setUseSaved(false); setRememberPassword(false); clearMessages();
    set(value);
  }
  function updateRemember(enabled: boolean) {
    setRememberPassword(enabled);
    if (!enabled) {
      setUseSaved(false);
      if (hint?.hasPassword && hint.server === server && hint.identifier === name) {
        run(() => client.forgetPassword(), true);
      }
    }
  }
  const [providers, setProviders] = useState<Awaited<ReturnType<typeof client.oauthProviders>>>([]);
  const [oauthStage, setOAuthStage] = useState<'pair' | 'pending' | 'mfa'>();
  const [pairing, setPairing] = useState<{ userCode: string; expiresAt: number }>();
  const oauthEpoch = useRef(0);
  const zh = lang === 'zh';
  function clearOAuth() {
    oauthEpoch.current++;
    client.cancelOAuth(); setPairing(undefined); setOAuthStage(undefined); setCode('');
  }
  useEffect(() => {
    setProviders([]); setOAuthStage(undefined); setPairing(undefined);
    return () => { oauthEpoch.current++; client.cancelOAuth(); };
  }, [server, page, client]);
  useEffect(() => {
    if (!pairing) return;
    const timer = setTimeout(() => {
      oauthEpoch.current++; client.cancelOAuth();
      setPairing(undefined); setOAuthStage(undefined); setCode(''); setError('expired');
    }, Math.max(0, pairing.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [pairing, client]);
  function oauthUI() {
    const frozenServer = server;
    if (oauthStage && pairing) return <View style={[s.card, { gap: 8 }]}>
      {oauthStage !== 'mfa' && <>
        <Text style={s.h2}>{zh ? '确认浏览器授权' : 'Confirm browser authorization'}</Text>
        <Text style={s.small}>{zh
          ? '只输入这台设备上的配对码。不要使用别人发来的代码，也不要把你的代码发给别人。'
          : 'Enter only the code shown on this device. Never use a code someone sent you or share your code.'}</Text>
        <Text style={s.h2} accessibilityLabel={pairing.userCode.split('').join(' ')}>{pairing.userCode}</Text>
        <BrandButton label={zh ? '打开系统浏览器' : 'Open system browser'} action={() => run(async () => {
          const epoch = oauthEpoch.current;
          await Linking.openURL(client.openOAuth(frozenServer));
          if (epoch === oauthEpoch.current) setOAuthStage('pending');
        }, true)} />
      </>}
      {oauthStage === 'pending' && <Text style={s.small}>{zh ? '完成浏览器授权后返回这里。' : 'Return here after authorizing in the browser.'}</Text>}
      {oauthStage === 'pending' && <Text style={s.small}>{t.oauthLinkFirst}</Text>}
      {oauthStage === 'mfa' && <>
        <Text style={s.small}>{zh ? '请输入 Wmind 双重验证代码，不是配对码。' : 'Enter your Wmind two-factor code, not the pairing code.'}</Text>
        {field(t.code, code, setCode, 'code')}
      </>}
      {oauthStage !== 'pair' && <Line icon="check" label={zh ? '检查登录结果' : 'Check sign-in'}
        disabled={oauthStage === 'mfa' && !code.trim()} action={() => run(async () => {
          const epoch = oauthEpoch.current;
          const result = await client.finishOAuth(frozenServer, oauthStage === 'mfa' ? code : undefined);
          if (epoch !== oauthEpoch.current) return;
          setCode('');
          if (result === 'success') { clearOAuth(); setSuccess('signedIn'); }
          else setOAuthStage(result);
        }, true)} />}
      <Line icon="x" label={t.cancel} action={clearOAuth} />
    </View>;
    return <>
      <Line icon="globe" label={zh ? '检查第三方登录选项' : 'Check third-party sign-in options'} action={() =>
        run(async () => {
          const epoch = oauthEpoch.current;
          const options = await client.oauthProviders(frozenServer);
          if (epoch === oauthEpoch.current) setProviders(options);
        }, true)} />
      {providers.map(provider => <Line key={provider} icon="globe" label={provider === 'google' ? 'Google' : 'Linux DO'}
        action={() => run(async () => {
          const epoch = oauthEpoch.current;
          const value = await client.beginOAuth(frozenServer, provider);
          if (epoch === oauthEpoch.current) { setPairing(value); setOAuthStage('pair'); }
        }, true)} />)}
      {providers.length > 0 && <Text style={s.small}>{t.oauthLinkFirst}</Text>}
    </>;
  }
  function signIn() {
    if (client.verifying) return <>
      <Text style={s.small}>{name} · {server}</Text>
      {field(t.code, code, setCode, 'code')}
      <BrandButton label={t.verify} action={doLogin} disabled={!code.trim()} />
      <Line icon="arrow-left" label={t.back} action={() => { client.cancelVerification(); setCode(''); clearMessages(); setPage('account'); }} />
    </>;
    if (oauthStage) return oauthUI();
    return <>
      <Text style={s.small}>{t.loginHint}</Text>
      {field(t.server, server, value => changeIdentity(setServer, value), 'url')}
      {field(t.user, name, value => changeIdentity(setName, value))}
      {field(saved ? t.savedPassword : t.pass, pass, value => { setUseSaved(false); setPass(value); }, 'secret')}
      <View style={[s.row, { minHeight: 44 }]}>
        <View style={{ flex: 1 }}>
          <Text style={s.body}>{t.rememberPassword}</Text>
          {rememberPassword && <Text style={s.small}>{t.rememberHint}</Text>}
        </View>
        <Switch testID="remember-password" accessibilityLabel={t.rememberPassword} value={rememberPassword}
          onValueChange={updateRemember} />
      </View>
      <BrandButton icon="log-in" label={t.login} action={doLogin} disabled={!name.trim() || (!pass && !saved) || !server.trim()} />
      {oauthUI()}
      {(hint || client.loginMemoryError) && <Line icon="trash-2" label={t.forgetLogin} action={() =>
        confirm(t.forgetLogin, t.forgetHint, () => run(async () => {
          await client.forgetLogin();
          changeIdentity(setServer, ''); setName('');
        }, true), true)} />}
    </>;
  }

  function loadMaps(n: number, bin = false) {
    run(async () => {
      if (bin) setDeleted(await trash(client, n));
      else setItems(await sync.list(n));
      setNumber(n);
      navigate(bin ? 'trash' : 'maps');
    });
  }
  function paging(length: number, bin = false) {
    return <View style={[s.row, { justifyContent: 'space-between' }]}>
      <Button label={t.prev} disabled={number <= 1} icon="chevron-left" action={() => loadMaps(number - 1, bin)} />
      <Text style={s.small}>{number}</Text>
      <Button label={t.refresh} icon="refresh-ccw" action={() => loadMaps(number, bin)} />
      <Button label={t.next} disabled={length < pageSize} icon="chevron-right" action={() => loadMaps(number + 1, bin)} />
    </View>;
  }
  function showMap(key: string) {
    const value = library.list().find(v => v.key === key);
    ensure(value, 'changed');
    setEntry(value);
    navigate('sync');
  }
  function showResult(result: Outcome) {
    showMap(result.key);
    if (result.kind === 'conflict') setConflict(result);
    else setSuccess(result.kind);
  }
  function mapList() {
    return <>
      {paging(items.length)}
      {!items.length && <Text style={s.body}>{t.empty}</Text>}
      {items.map(item => {
        const key = sync.find(item.uid);
        return <Line key={item.uid} icon={key ? 'refresh-cw' : 'download-cloud'} label={item.title}
          detail={(key ? t.sync : t.download) + ' · v' + item.version + ' · ' + date(item.updatedAt)}
          action={() => key ? run(async () => showMap(key)) : confirm(t.download, item.title, () =>
            run(async () => showResult(await sync.download(item.uid))))} />;
      })}
    </>;
  }
  function binList() {
    return <>
      {paging(deleted.length, true)}
      {!deleted.length && <Text style={s.body}>{t.empty}</Text>}
      {deleted.map(item => <Line key={item.uid} icon="rotate-ccw" label={item.title}
        detail={t.restore + (item.expiresAt ? ' · ' + t.expires + ' ' + date(item.expiresAt) : '')}
        action={() => confirm(t.restore, item.title, () => run(async () => {
          await restoreMap(client, item.uid);
          setDeleted(deleted.filter(v => v.uid !== item.uid));
          setSuccess('restored');
        }))} />)}
    </>;
  }
  function showDevices() {
    run(async () => {
      const data = await devices(client);
      setSessions(data);
      setFactor(await security(client));
      navigate('devices');
    });
  }
  function deviceList() {
    return <>
      {factor && card(<>
        <Text style={s.body}>{t.twoFactor} · {factor.enabled ? t.enabled : t.disabled}</Text>
        {factor.enabled && <Text style={s.small}>{t.remaining} · {factor.remaining}</Text>}
      </>)}
      {sessions.map(item => card(<>
        <Text style={s.body}>{item.device}{item.current ? ' · ' + t.thisDevice : ''}</Text>
        <Text style={s.small}>{t.lastSeen} · {date(item.lastActiveAt)}</Text>
        {!item.current && <Line icon="log-out" label={t.revokeDevice} danger action={() => confirm(t.revokeDevice,
          item.device + '\n' + t.revokeHint, () => run(async () => {
            await revokeDevice(client, item); setSessions(sessions.filter(v => v.id !== item.id));
          }), true)} />}
      </>, item.id))}
      <Line icon="refresh-cw" label={t.refresh} action={showDevices} />
    </>;
  }
  function account() {
    const recent = sync.recent();
    return <>
      <BrandButton label={t.maps} icon="cloud" action={() => loadMaps(1)} />
      <Line icon="refresh-cw" label={automatic.running ? t.autoWorking : t.syncNow} action={syncNow}
        disabled={automatic.running} detail={automatic.error || automatic.result?.failed ? t.autoRetry :
          automatic.result?.deferred ? t.autoPending : automatic.last !== undefined ? t.lastSync + ' · ' + date(automatic.last) : undefined} />
      <Line label={t.devices} icon="shield" action={showDevices} />
      <Line label={t.trash} icon="trash-2" action={() => loadMaps(1, true)} />
      <Line label={t.ai} icon="zap" action={() => navigate('ai')} />
      {!!recent.length && <Line label={t.recent} icon="clock" action={() => navigate('recent')} />}
      {hint?.hasPassword && <Line label={t.forgetPassword} icon="key" action={() =>
        confirm(t.forgetPassword, t.dropHint, () => run(() => client.forgetPassword(), true), true)} />}
      <Line label={t.logout} icon="log-out" danger action={() => confirm(t.logout,
        hint?.hasPassword ? t.logoutHint + ' ' + t.rememberHint : t.logoutHint, () => run(async () => {
        const remote = await client.logout();
        setEntry(undefined); setShares([]); setSessions([]); setItems([]); setDeleted([]);
        setPreview(undefined); setPrompt(''); setFactor(undefined);
        navigate('account');
        setSuccess(remote ? 'signedOut' : 'offlineLogout');
      }, true), true)} />
    </>;
  }
  function loadShares(key: string) {
    run(async () => {
      setShares(await links(client, sync, key));
      setSharesLoaded(true);
      navigate('links');
    });
  }
  const loadInitialShares = useEffectEvent((key: string) => loadShares(key));
  const initialShareKey = standalone === 'share' ? initial?.key : undefined;
  useEffect(() => {
    if (initialShareKey) loadInitialShares(initialShareKey);
  }, [initialShareKey]);
  function showSharePage(item: Entry) {
    if (!openSharePage) return;
    Keyboard.dismiss();
    if (standalone === 'account') openSharePage(item);
    else setLeavingFor(item);
  }
  function mapPanel(snapshot: Entry) {
    const item = library.list().find(row => row.key === snapshot.key);
    if (!item) return <Text style={s.small}>{t.missing}</Text>;
    const state = sync.status(item);
    const localOnly = state === 'unbound' || state === 'pending';
    const binding = localOnly || state === 'other' ? undefined : sync.owned(item.key);
    const summary = syncSummary(state, binding, locale);
    const resolve = (snapshot: Conflict, choice: Decision) => {
      const title = choice === 'local' ? t.localChoice : choice === 'cloud' ? t.cloudChoice : t.copyChoice;
      const note = choice === 'local' ? t.localHint : choice === 'cloud' ? t.cloudHint : t.copyHint;
      confirm(title, note, () => run(async () => showResult(await sync.resolve(snapshot, choice, item.title + ' · ' + t.suffix))),
        choice !== 'copy');
    };
    return <>
      {card(<>
        <Text accessibilityRole="header" style={s.h2}>{item.title}</Text>
        <Text testID="cloud-map-status" style={[s.body, (state === 'conflict' || state === 'removedRemote') && { color: colors.red }]}>
          {t[state]}
        </Text>
        {state !== 'other' && <Text testID="cloud-map-last-sync" style={s.small}>
          {t.lastSync}: {summary.lastSync ?? (localOnly ? t.neverSynced : t.syncUnknown)}
        </Text>}
      </>)}
      {state === 'other' ? <Text style={s.small}>{t.wrongAccount}</Text> : state === 'removedRemote' ? <>
        <Text style={s.small}>{t.missing}</Text>
        <Line label={t.sync} icon="refresh-cw" action={() => run(async () => showResult(await sync.sync(item.key)))} />
      </> : conflict ? <>
        {card(<>
          <Text style={s.label}>{t.cloud} · v{conflict.remote.version}</Text>
          <Text style={s.body}>{conflict.remote.title}</Text>
          <Text style={s.small}>{conflict.remote.nodeCount} {t.nodes} · {date(conflict.remote.updatedAt)}</Text>
        </>)}
        <BrandButton icon="copy" label={t.copyChoice} action={() => resolve(conflict, 'copy')} />
        <Line icon="upload-cloud" label={t.localChoice} detail={t.localHint} action={() => resolve(conflict, 'local')} />
        <Line icon="download-cloud" label={t.cloudChoice} detail={t.cloudHint} action={() => resolve(conflict, 'cloud')} />
      </> : <>
        {localOnly && <Text style={s.small}>{t.uploadHint}</Text>}
        {state === 'conflict' && <Text style={s.small}>{t.reviewConflict}</Text>}
        <BrandButton testID="cloud-map-sync" icon={localOnly ? 'upload-cloud' : 'refresh-cw'} label={localOnly ? t.upload : t.sync} action={() => {
          const doSync = () => run(async () => showResult(await sync.sync(item.key, localOnly)));
          if (localOnly) confirm(t.upload, item.title + '\n' + user?.server + '\n' + t.uploadHint, doSync);
          else doSync();
        }} />
      </>}
      {summary.canOpenShares && <Line testID="cloud-map-shares" icon="link" label={t.links} action={() => showSharePage(item)} />}
    </>;
  }

  function shareList(item: Entry) {
    const ready = sync.status(item) === 'synced';
    return <>
      <Text style={s.body}>{item.title}</Text>
      {!ready && <Text style={s.small}>{t.notSynced}</Text>}
      <BrandButton icon="plus" label={t.newLink} disabled={!ready || !sharesLoaded} action={() => navigate('newLink')} />
      {sharesLoaded && !shares.length && <Text style={s.small}>{t.empty}</Text>}
      {shares.map(link => {
        const expired = link.expires !== null && !(Date.parse(link.expires) > Date.now());
        return card(<>
          <Text style={s.body}>{link.hasPassword ? t.locked : t.unlocked} · {date(link.created)}</Text>
          <Text style={s.small}>{[link.allowDownload && t.allowDownload, link.showNotes && t.showNotes,
            expired ? t.expiredLink : link.expires && t.expires + ' ' + date(link.expires)].filter(Boolean).join(' · ')}</Text>
          {!expired && <Text selectable style={s.small}>{link.url}</Text>}
          <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>
            {!expired && <Button label={t.share} icon="share" action={() => {
              void Share.share({ message: link.url }).catch(() => setError('unsupported'));
            }} />}
            <Button label={t.revoke} icon="trash-2" color={colors.red} action={() =>
              confirm(t.revoke, t.revokeLinkHint, () => run(async () => {
                await revokeLink(client, sync, item.key, link);
                setShares(shares.filter(v => v.uid !== link.uid));
              }), true)} />
          </View>
        </>, link.uid);
      })}
      <Line icon="refresh-ccw" label={t.refresh} action={() => loadShares(item.key)} />
    </>;
  }
  function shareEditor(item: Entry) {
    const hint = settings.password ? t.lockedHint : t.publicHint;
    return <>
      <Text style={s.body}>{item.title}</Text>
      <Text style={s.small}>{t.shareHint}</Text>
      {field(t.linkPass, settings.password, password => setSettings({ ...settings, password }), 'secret')}
      <Text style={s.small}>{hint}</Text>
      <Text style={s.label}>{t.validity}</Text>
      <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>
        {([1, 7, 30] as const).map(days => <Pressable key={days} accessibilityRole="radio"
          accessibilityState={{ checked: settings.expiresInDays === days }} onPress={() => setSettings({ ...settings, expiresInDays: days })}
          style={[s.row, { minHeight: 44, paddingHorizontal: 14, borderRadius: 16,
            backgroundColor: settings.expiresInDays === days ? colors.tint : colors.field }]}>
          <Text style={[s.body, { color: settings.expiresInDays === days ? colors.accent : colors.ink }]}>
            {days} {t.days}
          </Text>
        </Pressable>)}
      </View>
      {(['showNotes', 'allowDownload'] as const).map(key => <View key={key} style={[s.row, { minHeight: 44 }]}>
        <Text style={[s.body, { flex: 1 }]}>{t[key]}</Text>
        <Switch accessibilityLabel={t[key]} value={settings[key]} onValueChange={value => setSettings({ ...settings, [key]: value })} />
      </View>)}
      <BrandButton label={t.newLink} icon="link" action={() => confirm(t.create,
        [item.title, user?.server, hint, t.shareHint, settings.expiresInDays + ' ' + t.days,
          settings.showNotes && t.showNotes, settings.allowDownload && t.allowDownload].filter(Boolean).join('\n'), () => {
          setSettings({ ...settings, password: '' });
          run(async () => {
            const link = await createLink(client, sync, item.key, settings);
            setShares([link, ...shares]); navigate('links'); setSuccess('linkCreated');
          });
        })} />
    </>;
  }
  function ai() {
    return <>
      <Text style={s.small}>{t.aiHint}</Text>
      {field(t.aiInput, prompt, value => { setPrompt(value); setPreview(undefined); }, 'long')}
      <BrandButton icon="zap" label={t.aiSubmit} disabled={!prompt.trim()} action={() =>
        confirm(t.aiSubmit, user?.server + '\n' + t.aiHint, () => run(async () => {
          setPreview(undefined); setPreview(await generate(client, prompt));
        }))} />
      {preview && <>
        <AIPreview doc={preview} />
        <Line icon="save" label={t.aiSave} action={() => run(async () => {
          if (create) { if (create(preview)) close(); return; }
          library.insert(preview);
          navigate(aiEntry ?? 'account'); setSuccess('aiSaved');
        })} />
      </>}
    </>;
  }
  function renderPanel() {
    try { return contents(); }
    catch { return <Text style={[s.body, { color: colors.red }]}>{t.saveFailed}</Text>; }
  }
  function contents() {
    if (!user) return standalone === 'share' ? <Text style={s.body}>{t.reauth}</Text> : signIn();
    switch (page) {
      case 'maps': return mapList();
      case 'recent': return sync.recent().map(item => <Line key={item.local} label={item.title}
        icon="clock" detail={'v' + item.version + ' · ' + date(item.syncedAt)}
        action={() => run(async () => showMap(item.local))} />);
      case 'trash': return binList();
      case 'devices': return deviceList();
      case 'sync': return entry ? mapPanel(entry) : account();
      case 'links': return entry ? shareList(entry) : <Text style={s.body}>{t.missing}</Text>;
      case 'newLink': return entry ? shareEditor(entry) : <Text style={s.body}>{t.missing}</Text>;
      case 'aiSettings': return <ServerSettings key={aiRevision} client={client} generate={() => navigate('ai')}
        save={(initial, draft) => run(async () => {
          // A fast save can skip the busy frame. Always discard the submitted key and reload.
          setAIRevision(v => v + 1);
          await saveSiteAI(client, initial, draft);
          setSuccess('aiConfigured');
        })} />;
      case 'ai': return ai();
      default: return account();
    }
  }
  const back = page === 'ai' && aiEntry === 'aiSettings' ? 'aiSettings' : page === 'newLink' ? 'links' : page === 'links' ? 'sync' : 'account';
  function screenBack() {
    const confirmation = GlassAlert.current();
    if (confirmation && !confirmation.toast) {
      GlassAlert.choose(confirmation);
      return true;
    }
    if (lock.current) return true;
    if (standalone === 'share' && page === 'newLink') navigate('links');
    else if (standalone === 'account' && user && accountStack.length) {
      navigate(accountStack[accountStack.length - 1], false);
      setAccountStack(stack => stack.slice(0, -1));
    } else leave();
    return true;
  }
  const onScreenBack = useEffectEvent(screenBack);
  useEffect(() => {
    if (!standalone) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', onScreenBack);
    return () => listener.remove();
  }, [standalone]);
  const body = <>
    {inlineGuard && !user && <Text accessibilityRole="header" style={s.h2}>{t.connect}</Text>}
    {user && standalone !== 'share' && <View style={[s.row, { gap: 8 }]}>
      {!standalone && page !== 'account' && page !== aiEntry && !busy && <Button icon="arrow-left" label={t.back} action={() => navigate(back)} />}
      <View style={{ flex: 1 }}>
        {page === 'sync' ? <Text numberOfLines={1} ellipsizeMode="middle"
          accessibilityLabel={user.username + ', ' + user.server} style={s.small}>
          {user.username} · {user.server.replace(/^https:\/\//, '')}
        </Text> : <>
          <Text style={s.body}>{user.username}</Text>
          <Text style={s.small}>{user.server}</Text>
        </>}
      </View>
    </View>}
    {client.loginMemoryError && <Text accessibilityRole="alert" style={[s.body, { color: colors.red }]}>{t.memoryError}</Text>}
    {!!error && <Text accessibilityRole="alert" style={[s.body, { color: colors.red }]}>{t[error]}</Text>}
    {!!success && <Text accessibilityLiveRegion="polite" style={[s.body, { color: colors.accent }]}>{t[success]}</Text>}
    {busy ? <>
      <View style={[s.row, { padding: 12, gap: 12 }]}>
        <BrandingLoader label={t.working} size="small" />
        <Text style={s.body}>{t.working}</Text>
      </View>
      {busy === 'request' && <Line label={t.stop} icon="x-circle" action={() => client.cancelRequests()} />}
    </> : renderPanel()}
  </>;
  if (inlineGuard) return body;
  if (standalone === 'account') return <CloudPageFrame id="cloud-account-page" back={screenBack}
    title={!user || page === 'account' ? t.mine : t[page]}>{body}</CloudPageFrame>;
  if (standalone === 'share') return <CloudPageFrame id="cloud-share-page" back={screenBack}
    title={page === 'newLink' ? t.newLink : t.links}>{body}</CloudPageFrame>;
  return <Panel compact={!!user && (page === 'account' || page === 'recent' || page === 'sync' && !conflict)}
    title={!user ? t.connect : t[page]} close={leave} canClose={() => !lock.current}
    visible={!leavingFor} onDismiss={() => { if (leavingFor) openSharePage?.(leavingFor); }}>
    {body}
  </Panel>;
}
