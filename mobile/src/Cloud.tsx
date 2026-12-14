import { createContext, type ReactNode, useContext, useEffect, useReducer, useState } from 'react';
import type { WmindDocument } from '@/editor/model/types';
import { Text } from 'react-native';
import { Button, GlassAlert, Panel, useUI, type Icon } from './ui';
import type { Entry, Library } from './library';
import { CloudError } from './cloud/client';
import { nativeClient } from './cloud/native';
import { openSync, type Status, type Sync } from './cloud/sync';
import { cloudStrings } from './cloudStrings';
import { CloudSheet, type AIEntry } from './cloud/CloudSheet';

type Sheet = Pick<Props, 'library' | 'refresh'> & { client: ReturnType<typeof nativeClient>; sync: Sync };
type Context = { saveAI?: (doc: WmindDocument) => void; sheet?: Sheet; open: (entry?: Entry) => void; sync?: Sync; signedIn: boolean; ready: boolean };
const Context = createContext<Context>({ open() {}, signedIn: false, ready: false });
type Props = { library: Library; refresh: () => void; children: ReactNode };

export function CloudProvider({ library, refresh, children }: Props) {
  const [, redraw] = useReducer(n => n + 1, 0);
  const [client] = useState(() => nativeClient(redraw));
  const [sync, setSync] = useState<Sync>();
  const [request, setRequest] = useState<{ entry?: Entry }>();
  const [pending, setPending] = useState(true);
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

  function open(entry?: Entry) {
    if (pending) return;
    if (sync) { setRequest({ entry }); return; }
    void initialize().then(() => setRequest({ entry })).catch(e =>
      GlassAlert.alert(t.account, e instanceof CloudError ? t[e.code] : t.saveFailed));
  }
  const sheet = sync && { library, client, sync, refresh: () => { refresh(); redraw(); } };
  const saveAI = (doc: WmindDocument) => {
    library.insert(doc);
    try { refresh(); } catch { /* A successful insert must not be retried as a failed save. */ }
  };
  return <Context.Provider value={{ open, sync, sheet, saveAI, signedIn: !!client.identity(), ready: !pending }}>
    {children}
    {request && sheet && <CloudSheet {...sheet} initial={request.entry} close={() => setRequest(undefined)} />}
  </Context.Provider>;
}

export function useSaveAIDocument() { return useContext(Context).saveAI; }

// Render a single modal, including the normal HTTPS login / 2FA flow when signed out.
export function CloudAI(props: AIEntry & { close: () => void }) {
  const { sheet, ready } = useContext(Context);
  const { lang, s } = useUI();
  const t = cloudStrings[lang];
  if (!sheet) return <Panel title={t[props.aiEntry]} close={props.close}>
    <Text style={s.body}>{ready ? t.secure : t.working}</Text>
  </Panel>;
  return <CloudSheet key={sheet.client.generation} {...sheet} {...props} />;
}

export function AccountButton() {
  const { open, signedIn, ready } = useContext(Context);
  const { lang, colors } = useUI();
  return <Button testID="cloud-account" label={cloudStrings[lang].account} icon={signedIn ? 'user-check' : 'user'}
    color={signedIn ? colors.accent : colors.ink} disabled={!ready} action={() => open()} />;
}
const icons: Record<Status, Icon> = {
  unbound: 'cloud', other: 'lock', synced: 'check-circle', pending: 'upload-cloud', modified: 'refresh-cw', conflict: 'alert-triangle',
};
export function useMapSync(entry: Entry) {
  const { open, sync, ready, signedIn } = useContext(Context);
  const { lang, colors } = useUI();
  const t = cloudStrings[lang];
  let state: Status = 'unbound';
  try { if (signedIn && sync) state = sync.status(entry); } catch { /* Local files still work. */ }
  const color = state === 'conflict' ? colors.red : state === 'unbound' || state === 'other' ? colors.dim : colors.accent;
  return { label: t.sync, status: t[state], icon: icons[state], color, disabled: !ready, action: () => open(entry) };
}
export function SynchronizationButton({ entry }: { entry: Entry }) {
  const { label, status, ...button } = useMapSync(entry);
  return <Button label={label + ' · ' + entry.title + ' · ' + status} testID={'cloud-sync-' + entry.key} {...button} />;
}
