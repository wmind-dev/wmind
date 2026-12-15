import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { AppState, BackHandler, Keyboard, Share, Switch, Text, TextInput, View } from 'react-native';
import { setStringAsync } from 'expo-clipboard';
import { BrandingLoader } from '../BrandingLoader';
import { CloudPageFrame } from './CloudPageFrame';
import { BrandButton, Button, GlassAlert, useUI } from '../ui';
import { cloudStrings } from '../cloudStrings';
import { strings } from '../strings';
import { CloudError, type CloudClient, type ErrorCode } from './client';
import { listOwnedLinks, revokeOwnedLink, updateOwnedLink, type OwnedShareLink, type OwnedLinkUpdate } from './ownedLinks';
import { editShare, linkStatus, shareChanges } from './shareDraft';
import { shareText } from './shareText';
import type { Sync } from './sync';

type Props = { client: CloudClient; sync: Sync; close: () => void; openMap: (key: string) => void };
type List = Awaited<ReturnType<typeof listOwnedLinks>>;

export function MyShares({ client, sync, close, openMap }: Props) {
  const { colors, s, lang } = useUI();
  const t = cloudStrings[lang], m = shareText[lang];
  const [data, setData] = useState<List>();
  const [editing, edit] = useState<OwnedShareLink>();
  const [busy, setBusy] = useState<'read' | 'write'>();
  const [error, setError] = useState<ErrorCode>();
  const [expanded, expand] = useState<string>();
  const [revealed, reveal] = useState<string>();
  const [now, setNow] = useState(Date.now);
  const [generation] = useState(client.generation);
  const mounted = useRef(true);
  const request = useRef<AbortController | null>(null);
  const current = () => mounted.current && client.isCurrent(generation);
  const date = (stamp: string) => new Date(stamp).toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-US');
  const page = data?.pagination.page ?? 1;
  const total = data?.pagination.totalPages ?? 0;

  async function run(mode: 'read' | 'write', task: (signal: AbortSignal) => Promise<List>) {
    if (!current() || request.current) return;
    const controller = request.current = new AbortController();
    setBusy(mode); setError(undefined); reveal(undefined);
    try {
      const next = await task(controller.signal);
      if (current() && request.current === controller) {
        setData(next); setNow(Date.now()); edit(undefined);
        if (mode === 'write') GlassAlert.toast(m.saved);
      }
    } catch (e) {
      if (current() && request.current === controller) {
        setError(e instanceof CloudError ? e.code : 'serverError');
        if (mode === 'read') setData(undefined);
      }
    } finally {
      if (request.current === controller) { request.current = null; setBusy(undefined); }
    }
  }
  function load(n: number) {
    void run('read', signal => listOwnedLinks(client, { page: n, pageSize: 8 }, signal));
  }
  useEffect(() => {
    mounted.current = true;
    load(1);
    const listener = AppState.addEventListener('change', state => {
      if (state !== 'active') reveal(undefined);
      else setNow(Date.now());
    });
    return () => {
      mounted.current = false;
      request.current?.abort();
      request.current = null;
      listener.remove();
    };
  }, [client, generation]);

  useEffect(() => {
    const next = Math.min(...(data?.items ?? []).map(link =>
      link.expiresAt && linkStatus(link, now) === 'active' ? Date.parse(link.expiresAt) : Infinity));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(1, Math.min(2_000_000_000, next - Date.now())));
    return () => clearTimeout(timer);
  }, [data, now]);

  function back() {
    if (busy === 'write') return;
    if (!editing) { close(); return; }
    Keyboard.dismiss();
    edit(undefined);
    setError(undefined);
    load(page);
  }
  const nativeBack = useEffectEvent(() => { back(); return true; });
  useEffect(() => {
    const hardware = BackHandler.addEventListener('hardwareBackPress', nativeBack);
    return () => hardware.remove();
  }, []);
  function openLocal(link: OwnedShareLink) {
    if (!current() || request.current) return;
    const key = localCopy(link);
    if (!key) { GlassAlert.toast(t.missing); return; }
    reveal(undefined);
    openMap(key);
  }

  function revoke(link: OwnedShareLink) {
    GlassAlert.alert(t.revoke, t.revokeLinkHint, [
      { text: t.cancel, style: 'cancel' },
      { text: t.revoke, style: 'destructive', onPress: () => void run('write', async signal => {
        await revokeOwnedLink(client, link.uid, signal);
        return listOwnedLinks(client, { page, pageSize: 8 }, signal);
      }) },
    ]);
  }
  async function send(link: OwnedShareLink, copy: boolean) {
    if (!current() || request.current) return;
    if (linkStatus(link) !== 'active') { setNow(Date.now()); GlassAlert.toast(m.disabled); return; }
    try {
      if (copy) {
        const ok = await setStringAsync(link.url);
        if (current()) GlassAlert.toast(ok ? m.copied : m.failed);
      } else await Share.share({ message: link.url });
    } catch { if (current()) GlassAlert.toast(m.failed); }
  }
  function localCopy(link: OwnedShareLink) {
    try { return sync.find(link.mapUid); } catch { return undefined; }
  }
  function row(link: OwnedShareLink) {
    const status = linkStatus(link, now);
    const title = link.mapTitle || strings[lang].untitled;
    const active = status === 'active';
    const shown = revealed === link.uid;
    const details = expanded === link.uid;
    const local = localCopy(link);
    return <View key={link.uid} style={[s.card, { gap: 7 }]}>
      <Text style={[s.body, { fontWeight: '700' }]}>{title}</Text>
      <Text style={s.small}>{[status === 'expiredLink' ? t.expiredLink : m[status],
        status !== 'revoked' && (link.expiresAt ? t.expires + ' ' + date(link.expiresAt) : m.permanent)].filter(Boolean).join(' · ')}</Text>
      <Text style={s.small}>{m.views} {link.viewCount} · {m.created} {date(link.createdAt)}</Text>
      {status !== 'revoked' && <Text style={s.small}>{[link.hasPassword ? t.locked : t.unlocked,
        link.allowDownload && t.allowDownload, link.showNotes && t.showNotes].filter(Boolean).join(' · ')}</Text>}
      {active && details && <Text selectable style={s.small}>{link.url}</Text>}
      {active && link.hasPassword && (link.password
        ? <View style={s.row}>
          <Text selectable={shown} style={[s.body, { flex: 1 }]}>{shown ? link.password : '••••'}</Text>
          <Button label={shown ? m.hide : m.reveal} icon={shown ? 'eye-off' : 'eye'} action={() => reveal(shown ? undefined : link.uid)} />
        </View> : <Text style={s.small}>{m.legacy}</Text>)}
      <View style={[s.row, { flexWrap: 'wrap', gap: 2 }]}>
        {active && <>
          <Button label={details ? m.hideLink : m.showLink} icon={details ? 'chevron-up' : 'link'}
            action={() => expand(details ? undefined : link.uid)} />
          <Button label={m.copy} icon="copy" action={() => void send(link, true)} />
          <Button label={t.share} icon="share" action={() => void send(link, false)} />
        </>}
        {local && <Button label={m.open} icon="file-text" action={() => openLocal(link)} />}
        {status !== 'revoked' && <>
          <Button label={m.edit} icon="sliders" action={() => { reveal(undefined); setError(undefined); edit(link); }} />
          <Button label={t.revoke} icon="trash-2" color={colors.red} action={() => revoke(link)} />
        </>}
      </View>
    </View>;
  }

  return <CloudPageFrame id="my-shares-page" title={editing ? m.edit : m.title} back={back}>
    {!!error && <Text accessibilityRole="alert" style={[s.body, { color: colors.red }]}>{t[error]}</Text>}
    {!!busy && <View style={[s.row, { gap: 10 }]}>
      <BrandingLoader label={t.working} size="small" />
      <Text style={s.small}>{t.working}</Text>
    </View>}
    {editing && data ? <Edit key={editing.uid} link={editing} busy={!!busy}
      save={patch => void run('write', async signal => {
        const next = await updateOwnedLink(client, editing.uid, patch, signal);
        return { ...data, items: data.items.map(link => link.uid === next.uid ? next : link) };
      })} /> : !busy && <>
      <View style={[s.row, { justifyContent: 'flex-end' }]}>
        {total > 1 && <>
          <Button label={t.prev} icon="chevron-left" disabled={page <= 1} action={() => load(page - 1)} />
          <Text style={[s.body, { flex: 1, textAlign: 'center' }]}>{page} / {total}</Text>
          <Button label={t.next} icon="chevron-right" disabled={page >= total} action={() => load(page + 1)} />
        </>}
        <Button label={m.reload} icon="refresh-cw" action={() => load(page)} />
      </View>
      {data?.items.length ? data.items.map(row) : !error && data && <Text style={s.body}>{m.empty}</Text>}
    </>}
  </CloudPageFrame>;
}

function Edit({ link, busy, save }: {
  link: OwnedShareLink; busy: boolean; save: (patch: OwnedLinkUpdate) => void;
}) {
  const { lang, colors, s } = useUI();
  const t = cloudStrings[lang], m = shareText[lang];
  const [draft, set] = useState(() => editShare(link));
  const { error, patch } = shareChanges(link, draft);
  function confirm() {
    if (!patch || busy) return;
    Keyboard.dismiss();
    const message = [m.confirm, patch.password === null && m.unlocked,
      patch.expiresInDays !== undefined && linkStatus(link) === 'expiredLink' && m.renew].filter(Boolean).join('\n');
    GlassAlert.alert(m.save, message, [
      { text: t.cancel, style: 'cancel' },
      { text: m.save, onPress: () => save(patch) },
    ]);
  }
  function toggle(key: 'allowDownload' | 'showNotes' | 'protect', label: string) {
    return <View style={[s.row, { minHeight: 44 }]}>
      <Text style={[s.body, { flex: 1 }]}>{label}</Text>
      <Switch value={draft[key]} disabled={busy} accessibilityLabel={label}
        onValueChange={value => set(previous => ({ ...previous, [key]: value, ...(key === 'protect' ? { password: '' } : {}) }))} />
    </View>;
  }
  const passwordLabel = link.hasPassword ? m.keepPassword : m.newPassword;
  return <>
    <View style={s.row}>
      <Text style={[s.body, { flex: 1 }]}>{link.mapTitle || strings[lang].untitled}</Text>
    </View>
    {toggle('protect', t.locked)}
    {draft.protect && <TextInput secureTextEntry editable={!busy} autoComplete="off" importantForAutofill="no"
      value={draft.password} maxLength={128} onChangeText={password => set(previous => ({ ...previous, password }))}
      style={s.input} autoCorrect={false} autoCapitalize="none" placeholder={passwordLabel}
      placeholderTextColor={colors.dim} accessibilityLabel={passwordLabel} />}
    <Text style={s.body}>{m.editDays}</Text>
    <TextInput editable={!busy} style={s.input} keyboardType="number-pad" value={draft.days}
      accessibilityLabel={m.editDays} onChangeText={days => set(previous => ({ ...previous, days }))} />
    <Text style={s.small}>{m.daysHint}</Text>
    {toggle('allowDownload', t.allowDownload)}
    {toggle('showNotes', t.showNotes)}
    {error && <Text accessibilityRole="alert" style={[s.small, { color: colors.red }]}>
      {error === 'shareInvalid' ? t.shareInvalid : m[error]}
    </Text>}
    <BrandButton label={m.save} icon="check" disabled={busy || !patch || !Object.keys(patch).length} action={confirm} />
  </>;
}
