import type { InlineGuard } from './ai/settingsInline';
import { createContext, type ReactNode, type ComponentRef, type Ref, useContext, useEffect, useEffectEvent, useReducer, useRef, useState } from 'react';
import type { WmindDocument } from '@/editor/model/types';
import { AppState, Text, type View } from 'react-native';
import { Button, GlassAlert, Panel, useUI, type Icon } from './ui';
import type { Entry, Library } from './library';
import { CloudError, object } from './cloud/client';
import { nativeClient } from './cloud/native';
import { openSync, type Status, type Sync } from './cloud/sync';
import { automaticSync, type AutoState } from './cloud/auto';
import { cloudStrings } from './cloudStrings';
import { MyShares } from './cloud/MyShares';
import { shareText } from './cloud/shareText';
import { CloudSheet, type AIEntry } from './cloud/CloudSheet';
import { resumeAccountSync, returnFromShares, shareRouteCurrent, type CloudRoute } from './cloud/route';
import { CloudPageFrame } from './cloud/CloudPageFrame';

type Sheet = Pick<Props, 'library' | 'refresh'> & {
  client: ReturnType<typeof nativeClient>; sync: Sync; automatic: AutoState; syncNow: () => void;
};
type ShareTrigger = { sharesTrigger?: Ref<ComponentRef<typeof View>> };
type Context = ShareTrigger & { go?: (route: CloudRoute) => void; openAccount?: () => void; saveAI?: (doc: WmindDocument) => void; sheet?: Sheet; open: (entry?: Entry) => void; sync?: Sync; signedIn: boolean; ready: boolean };
const Context = createContext<Context>({ open() {}, signedIn: false, ready: false });
type Props = ShareTrigger & { library: Library; refresh: () => void; children: ReactNode; go: (route: CloudRoute) => void };

export function CloudProvider({ library, refresh, children, go, sharesTrigger }: Props) {
  const [, redraw] = useReducer(n => n + 1, 0);
  const [client] = useState(() => nativeClient(redraw));
  const [sync, setSync] = useState<Sync>();
  const [request, setRequest] = useState<{ entry?: Entry }>();
  const [pending, setPending] = useState(true);
  const [automatic, setAutomatic] = useState<AutoState>({ running: false });
  const runner = useRef<ReturnType<typeof automaticSync>>(null);
  const generation = client.identity() ? client.generation : undefined;
  const refreshLibrary = useEffectEvent(() => {
    try { refresh(); } catch { /* Local library stays available on the next successful read. */ }
  });
  const initialGeneration = useEffectEvent(() => client.identity() ? client.generation : undefined);
  const { lang } = useUI();
  const t = cloudStrings[lang];

  // Neither unavailable keychain services nor a failed cloud schema can block local editing.
  async function initialize() {
    setPending(true);
    try {
      const value = openSync(library, client);
      if (!client.identity()) await client.restore();
      setSync(value);
      return value;
    } finally { setPending(false); }
  }
  useEffect(() => {
    void initialize().catch(() => { /* Report errors only if the user asks to connect. */ });
  }, [client, library]);

  useEffect(() => {
    if (!sync) return;
    const active = automaticSync({ sync: sync.auto, notify: setAutomatic, progress: refreshLibrary });
    runner.current = active;
    active.account(initialGeneration());
    active.foreground(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
    const state = AppState.addEventListener('change', value => active.foreground(value === 'active'));
    const unsubscribe = library.observe(key => { if (sync.autoEligible(key)) active.dirty(); });
    return () => { state.remove(); unsubscribe(); active.dispose(); runner.current = null; };
  }, [sync, library]);
  useEffect(() => { runner.current?.account(generation); }, [generation]);

  useEffect(() => {
    const identity = client.identity();
    try { library.historySite(identity); } catch { return; }
    if (!identity || generation == null) return;
    const request = new AbortController();
    void client.request('/api/v1/site/config', 'GET', undefined, false, request.signal).then(config => {
      if (client.isCurrent(generation) && !request.signal.aborted && object(config)) {
        library.updateHistorySite(identity, config.mapHistoryRetention);
      }
    }).catch(() => { /* Keep a previously validated value for this exact account and server. */ });
    return () => request.abort();
  }, [client, library, generation]);

  function open(entry?: Entry) {
    if (pending) return;
    if (sync) { setRequest({ entry }); return; }
    void initialize().then(() => setRequest({ entry })).catch(e =>
      GlassAlert.alert(t.account, e instanceof CloudError ? t[e.code] : t.saveFailed));
  }
  function openAccount() {
    if (pending) return;
    go({ kind: 'account' });
    if (!sync) void initialize().catch(e =>
      GlassAlert.alert(t.account, e instanceof CloudError ? t[e.code] : t.saveFailed));
  }
  const sheet = sync && { library, client, sync, automatic, syncNow: () => runner.current?.retry(),
    refresh: () => { refresh(); redraw(); } };
  const saveAI = (doc: WmindDocument) => {
    library.insert(doc);
    try { refresh(); } catch { /* A successful insert must not be retried as a failed save. */ }
  };
  return <Context.Provider value={{ open, openAccount, go, sync, sheet, sharesTrigger, saveAI, signedIn: !!client.identity(), ready: !pending }}>
    {children}
    {request && sheet && <CloudSheet key={client.generation} {...sheet} initial={request.entry}
      openSharePage={entry => {
        if (generation === undefined || !client.isCurrent(generation)) return;
        setRequest(undefined);
        go({ kind: 'share', entry, generation, from: 'sync' });
      }} close={() => setRequest(undefined)} />}
  </Context.Provider>;
}

export function CloudScreen({ route, navigate, openMap }: {
  route: CloudRoute; navigate: (next: CloudRoute | 'home') => void;
  openMap: (key: string, stillAllowed?: () => boolean) => void;
}) {
  const { sheet, open, ready } = useContext(Context);
  const { lang, s } = useUI();
  const t = cloudStrings[lang];
  const generation = sheet?.client.identity() ? sheet.client.generation : undefined;
  const stale = route.kind !== 'account' && !shareRouteCurrent(route, generation);
  function closeShares() {
    if (route.kind !== 'share') { navigate('home'); return; }
    const actual = sheet?.client.identity() ? sheet.client.generation : undefined;
    const next = returnFromShares(route, actual);
    navigate(next.page);
    if (next.sync) open(next.sync);
  }
  const leaveStale = useEffectEvent(closeShares);
  useEffect(() => { if (stale) leaveStale(); }, [stale]);
  if (stale) return null;
  if (route.kind === 'account') {
    if (!sheet) return <CloudPageFrame id="cloud-account-page" title={t.mine} back={() => navigate('home')}>
      <Text style={s.body}>{ready ? t.secure : t.working}</Text>
    </CloudPageFrame>;
    return <CloudSheet key={'account:' + sheet.client.generation} {...sheet} standalone="account"
      initial={resumeAccountSync(route, generation)} close={() => navigate('home')} openSharePage={entry => {
        if (generation !== undefined && sheet.client.isCurrent(generation))
          navigate({ kind: 'share', entry, generation, from: 'account' });
      }} />;
  }
  if (!sheet) return null;
  if (route.kind === 'myShares') return <MyShares key={'myShares:' + route.generation}
    client={sheet.client} sync={sheet.sync} close={() => navigate('home')}
    openMap={key => openMap(key, () => sheet.client.isCurrent(route.generation))} />;
  return <CloudSheet key={'share:' + route.generation + ':' + route.entry.key} {...sheet} standalone="share"
    initial={route.entry} close={closeShares} />;
}

export function useSaveAIDocument() { return useContext(Context).saveAI; }

// Render a single modal, including the normal HTTPS login / 2FA flow when signed out.
export function CloudAI(props: AIEntry & { close: () => void; inlineGuard?: InlineGuard }) {
  const { sheet, ready } = useContext(Context);
  const { lang, s } = useUI();
  const t = cloudStrings[lang];
  if (!sheet) {
    const pending = <Text style={s.body}>{ready ? t.secure : t.working}</Text>;
    return props.inlineGuard ? pending : <Panel title={t[props.aiEntry]} close={props.close}>{pending}</Panel>;
  }
  return <CloudSheet key={sheet.client.generation} {...sheet} {...props} />;
}

export function MySharesButton() {
  const { sheet, signedIn, go, sharesTrigger } = useContext(Context);
  const { lang } = useUI();
  if (!signedIn || !sheet || !go) return null;
  const { client } = sheet;
  const generation = client.generation;
  return <Button buttonRef={sharesTrigger} testID="my-shares" label={shareText[lang].title} icon="link" action={() => {
    if (client.isCurrent(generation)) go({ kind: 'myShares', generation });
  }} />;
}

export function AccountButton({ trigger }: { trigger?: Ref<ComponentRef<typeof View>> }) {
  const { openAccount, signedIn, ready } = useContext(Context);
  const { lang, colors } = useUI();
  return <Button buttonRef={trigger} testID="cloud-account" label={cloudStrings[lang].mine} icon={signedIn ? 'user-check' : 'user'}
    color={signedIn ? colors.accent : colors.ink} disabled={!ready} action={() => openAccount?.()} />;
}
const icons: Record<Status, Icon> = {
  unbound: 'cloud', other: 'lock', synced: 'check-circle', pending: 'upload-cloud', modified: 'refresh-cw', conflict: 'alert-triangle', removedRemote: 'archive',
};
export function useMapSync(entry: Entry) {
  const { open, sync, ready, signedIn } = useContext(Context);
  const { lang, colors } = useUI();
  const t = cloudStrings[lang];
  let state: Status = 'unbound';
  try { if (signedIn && sync) state = sync.status(entry); } catch { /* Local files still work. */ }
  const color = state === 'conflict' || state === 'removedRemote' ? colors.red : state === 'unbound' || state === 'other' ? colors.dim : colors.accent;
  return { label: t.sync, status: t[state], icon: icons[state], color, disabled: !ready, action: () => open(entry) };
}
export function SynchronizationButton({ entry }: { entry: Entry }) {
  const { label, status, ...button } = useMapSync(entry);
  return <Button label={label + ' · ' + entry.title + ' · ' + status} testID={'cloud-sync-' + entry.key} {...button} />;
}

// Expose only the established account and existing binding, not unrelated cloud maps.
export function useAssistantCloud(key: string) {
  const { sheet, signedIn } = useContext(Context);
  if (!sheet || !signedIn) return;
  const { client, sync } = sheet;
  try {
    const binding = sync.owned(key);
    if (!binding.version || binding.conflict) return;
    return { client, mapUid: binding.remote, mapVersion: binding.version, generation: client.generation };
  } catch { return; }
}
