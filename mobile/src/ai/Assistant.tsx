import { type ComponentRef, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AccessibilityInfo, BackHandler, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import Feather from '@expo/vector-icons/Feather';
import { useStore } from 'zustand';
import { AIEditRejected, captureAIEdit, prepareAIEdit, type AIEditSnapshot } from '@/editor/commands/ai-edit';
import { useAssistantCloud } from '../Cloud';
import { BrandButton, useUI, type Icon } from '../ui';
import type { Session } from '../library';
import { validPrompt } from './document';
import { chatCopy } from './chatCopy';
import { replayQuestion } from './replayQuestion';
import { composerHeight } from './composerLayout';
import { localAI } from './native';
import type { AIProfile } from './standalone';
import { editTurn, listEditSessions, loadEditSession, markEdit, openEditSession, type EditHistory,
  type EditSession, type OutboundEdit } from './editCloud';
import type { ChatText, EditReply } from './editReply';

type Cloud = NonNullable<ReturnType<typeof useAssistantCloud>>;
type Turn = { reasoningSummary?: string; id: string; role: ChatText['role']; content: string; status?: EditHistory['status'] };
type Request = { cloud: Cloud; session: EditSession; body: OutboundEdit; snapshot: AIEditSnapshot };
type DraftEdit = { plan: ReturnType<typeof prepareAIEdit>; snapshot: AIEditSnapshot; request?: Request; deleted: string[] };

function Choice({ label, icon, action, disabled, selected, testID }: {
  label: string; icon: Icon; action: () => void; disabled?: boolean; selected?: boolean; testID?: string;
}) {
  const { s, colors } = useUI();
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} disabled={disabled}
    accessibilityState={{ disabled, selected }} onPress={action} style={({ pressed }) => [s.row, {
      maxWidth: '100%', minHeight: 44, gap: 6, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6,
      opacity: disabled ? 0.5 : 1, backgroundColor: pressed ? colors.pressed : selected ? colors.tint : colors.field,
    }]}>
    <Feather name={icon} color={selected ? colors.accent : colors.dim} size={17} />
    <Text style={[s.small, { flexShrink: 1, color: colors.ink }]}>{label}</Text>
  </Pressable>;
}

function IconAction({ label, icon, action, disabled = false, active = false, expanded, primary, hint, caption, testID }: {
  label: string; icon: Icon; action: () => void; disabled?: boolean; active?: boolean;
  expanded?: boolean; primary?: boolean; hint?: string; caption?: string; testID: string;
}) {
  const { s, colors } = useUI();
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label}
    accessibilityHint={hint} accessibilityState={{ disabled, selected: active || undefined, expanded }}
    disabled={disabled} onPress={action} style={({ pressed }) => [s.round, {
      flexShrink: 0, opacity: disabled ? 0.45 : 1,
      backgroundColor: pressed ? colors.pressed : primary && !disabled ? colors.brand : active ? colors.tint : colors.field,
    }]}>
    <Feather name={icon} size={caption ? 16 : 20} color={primary && !disabled ? colors.onAccent : active ? colors.accent : colors.ink} />
    {caption && <Text maxFontSizeMultiplier={1.3} numberOfLines={1}
      style={[s.label, { fontSize: 10, color: active ? colors.accent : colors.ink }]}>{caption}</Text>}
  </Pressable>;
}

export function Assistant({ session, close }: { session: Session; close: () => void }) {
  const { lang, colors, s, aiMode } = useUI();
  const t = chatCopy[lang];
  const cloud = useAssistantCloud(session.key);
  const editor = useStore(session.store);
  const [profile, setProfile] = useState<AIProfile | null>(null);
  const [provider, setProvider] = useState<'cloud' | 'device'>(aiMode === 'local' ? 'device' : 'cloud');
  const [edit, setEdit] = useState(false);
  const [outgoing, setOutgoing] = useState('');
  const [summary, showSummary] = useState<string>();
  const composer = useRef<ComponentRef<typeof TextInput>>(null);
  const heading = useRef<ComponentRef<typeof Text>>(null);
  const insets = useSafeAreaInsets();
  const [text, updateText] = useState('');
  const [contentHeight, setContentHeight] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const { height: windowHeight, fontScale } = useWindowDimensions();
  const input = composerHeight(contentHeight, fontScale, windowHeight);
  const [historyOpen, setHistoryOpen] = useState(false);
  const shouldScroll = useRef(false);
  function setText(value: string) {
    if (!value) setContentHeight(0);
    updateText(value);
  }
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState('');
  const [notice, notify] = useState('');
  const [pending, setPending] = useState<DraftEdit>();
  const [applied, setApplied] = useState<number>();
  const [history, setHistory] = useState<EditSession[]>();
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  const [early, setEarly] = useState<number>();
  const [readOnly, setReadOnly] = useState(false);
  const active = useRef<AbortController | null>(null);
  const retry = useRef<Request | undefined>(undefined);
  const resumed = useRef<EditSession | undefined>(undefined);
  const transcript = useRef<ComponentRef<typeof ScrollView>>(null);
  const life = useRef(true);
  const currentCloud = useRef(cloud);
  currentCloud.current = cloud;
  useEffect(() => {
    if (!menuOpen && !historyOpen) return;
    // Start at the top of the newly opened view, not the last message's offset.
    const frame = requestAnimationFrame(() => transcript.current?.scrollTo({ y: 0, animated: false }));
    return () => cancelAnimationFrame(frame);
  }, [menuOpen, historyOpen]);

  const identityTag = cloud && cloud.client.identity()?.server + '|' + cloud.client.identity()?.uid + '|' + cloud.generation + '|' + cloud.mapUid + '|' + editor.sheetId;
  useEffect(() => {
    life.current = true;
    void localAI.profile().then(p => { if (life.current) setProfile(p); }).catch(() => {});
    return () => { life.current = false; active.current?.abort(); };
  }, []);

  useEffect(() => {
    if (provider !== 'cloud') return;
    active.current?.abort();
    active.current = null;
    setBusy(false); setOutgoing(''); showSummary(undefined); setText(''); setTurns([]); setPending(undefined); setHistory(undefined); setHistoryOpen(false); setMenuOpen(false);
    setReadOnly(false); setEarly(undefined); setApplied(undefined); resumed.current = undefined; retry.current = undefined;
  }, [identityTag, provider]);

  function take() {
    if (active.current) return;
    const ctl = new AbortController();
    active.current = ctl;
    setBusy(true); warn('');
    return ctl;
  }
  function end(ctl: AbortController) {
    if (active.current === ctl) { active.current = null; if (life.current) { setBusy(false); setOutgoing(''); } }
  }
  function cancel() {
    active.current?.abort();
  }
  const current = (ctl: AbortController) => life.current && active.current === ctl && !ctl.signal.aborted;

  function sameSnapshot(snapshot: AIEditSnapshot, bound?: Cloud) {
    const live = session.store.getState();
    const selected = snapshot.context.selectedIds;
    if (live.doc !== snapshot.doc || live.revision !== snapshot.revision || live.sheetId !== snapshot.context.sheetId ||
      live.selection.length !== selected.length || !live.selection.every((id, i) => id === selected[i])) return false;
    const actual = currentCloud.current;
    return !bound || !!actual && actual.client === bound.client && actual.mapUid === bound.mapUid &&
      actual.mapVersion === bound.mapVersion && actual.generation === bound.generation && bound.client.isCurrent(bound.generation);
  }
  function patch(request: Request | undefined, status: 'applied' | 'cancelled') {
    if (!request || !request.cloud.client.isCurrent(request.cloud.generation)) return;
    void markEdit(request.cloud.client, request.session, request.body.requestId, status)
      .catch(() => { if (life.current) warn(t.markFailed); });
  }
  function apply(value: DraftEdit, confirmed: boolean) {
    setPending(undefined);
    if (!sameSnapshot(value.snapshot, value.request?.cloud)) { warn(t.stale); patch(value.request, 'cancelled'); return; }
    try {
      const previous = session.store.getState();
      previous.dispatch(value.plan.command(previous.revision, confirmed));
      const changed = session.store.getState();
      if (changed.revision !== previous.revision) {
        setApplied(changed.revision);
        if (changed.save.status === 'error') warn(t.notSaved);
        else { notify(t.changed); patch(value.request, 'applied'); }
      }
    } catch { warn(t.invalid); patch(value.request, 'cancelled'); }
  }
  function accept(result: EditReply, snapshot: AIEditSnapshot, explicit: boolean, request?: Request) {
    if (!sameSnapshot(snapshot, request?.cloud)) { warn(t.stale); patch(request, 'cancelled'); return; }
    if (!result.operations.length) return;
    if (!explicit || snapshot.context.truncated && result.operations.some(step => step.op === 'delete' || step.op === 'move')) {
      warn(t.invalid); patch(request, 'cancelled'); return;
    }
    try {
      const plan = prepareAIEdit(snapshot, { operations: result.operations });
      const deleted = result.operations.flatMap(op => op.op === 'delete'
        ? [snapshot.context.nodes.find(n => n.id === op.id)?.title || '…'] : []);
      const value = { plan, snapshot, request, deleted };
      if (plan.requiresConfirmation) setPending(value);
      else apply(value, false);
    } catch (e) {
      warn(e instanceof AIEditRejected && e.code === 'conflict' ? t.stale : t.invalid);
      patch(request, 'cancelled');
    }
  }
  async function send(repeat?: Request, reask?: string) {
    if (pending || readOnly) return;
    const ctl = take();
    if (!ctl) return;
    notify('');
    let request = repeat;
    try {
      const prompt = repeat?.body.prompt ?? validPrompt(reask ?? text);
      const editAllowed = reask === undefined && edit;
      if ([...prompt].length > 4000) throw Error('prompt limit');
      const state = session.store.getState();
      const snapshot = repeat?.snapshot ?? captureAIEdit(state.doc, state.sheetId, state.selection, state.revision);
      if (!sameSnapshot(snapshot, repeat?.cloud)) { warn(t.stale); retry.current = undefined; return; }
      const id = repeat?.body.requestId ?? randomUUID();
      shouldScroll.current = true;
      setOutgoing(prompt);
      if (provider === 'cloud' && cloud) {
        if (!request) {
          const saved = resumed.current ?? await openEditSession(cloud.client, cloud.mapUid, snapshot.context.sheetId,
            snapshot.doc.title, ctl.signal);
          if (!current(ctl) || !sameSnapshot(snapshot, cloud)) return;
          if (saved.mapUid !== cloud.mapUid || saved.sheetId !== snapshot.context.sheetId) { warn(t.stale); return; }
          resumed.current = saved;
          request = { cloud, session: saved, snapshot, body: { context: snapshot.context, prompt, allowEdits: editAllowed, requestId: id,
            expectedMapVersion: cloud.mapVersion, expectedVersion: saved.version } };
        }
        retry.current = request;
        const response = await editTurn(cloud.client, request.session, request.body, ctl.signal);
        if (!current(ctl)) return;
        if (response.turn.status === 'running') { warn(t.working); return; }
        resumed.current = { ...request.session, version: response.turn.sequence };
        retry.current = undefined;
        if (!response.result) { warn(response.turn.status === 'applied' ? t.stale : t.failed); return; }
        const result = response.result;
        shouldScroll.current = true;
        setTurns(previous => [...previous, { id: id + ':u', role: 'user', content: prompt },
          { id, role: 'assistant', content: result.reply, reasoningSummary: response.turn.reasoningSummary }]);
        setText('');
        accept(result, snapshot, request.body.allowEdits, request);
      } else if (provider === 'device' && profile) {
        const result = await localAI.edit(profile, snapshot.context, turns, prompt, editAllowed, ctl.signal);
        if (!current(ctl)) return;
        shouldScroll.current = true;
        setTurns(previous => [...previous, { id: id + ':u', role: 'user', content: prompt },
          { id, role: 'assistant', content: result.reply, reasoningSummary: result.reasoningSummary }]);
        setText('');
        accept(result, snapshot, editAllowed);
      } else warn(t.setup);
    } catch (e) {
      if (current(ctl)) warn(e instanceof AIEditRejected && e.code === 'unsupported' ? t.unsupported
        : e instanceof AIEditRejected ? t.invalid : t.failed);
    } finally { end(ctl); }
  }
  async function list(next: number) {
    if (!cloud || pending) return;
    const ctl = take();
    if (!ctl) return;
    try {
      const result = await listEditSessions(cloud.client, next, cloud.mapUid, editor.sheetId, ctl.signal);
      if (current(ctl) && cloud.client.isCurrent(cloud.generation)) {
        setHistory(before => [...(next > 1 ? before ?? [] : []), ...result.matching]);
        setMore(result.more); setPage(next);
      }
    } catch { if (current(ctl)) warn(t.failed); }
    finally { end(ctl); }
  }
  async function load(uid: string, before?: number) {
    if (!cloud || pending) return;
    const ctl = take();
    if (!ctl) return;
    try {
      const result = await loadEditSession(cloud.client, uid, ctl.signal, before);
      if (!current(ctl) || !cloud.client.isCurrent(cloud.generation)) return;
      if (result.session.mapUid !== cloud.mapUid || result.session.sheetId !== editor.sheetId) { warn(t.stale); return; }
      resumed.current = result.session;
      retry.current = undefined;
      setEarly(result.turns.length === 30 ? result.turns[0]?.sequence : undefined);
      setReadOnly(!result.canContinue);
      const items = result.turns.flatMap<Turn>(turn => [
        { id: turn.requestId + ':u', role: 'user', content: turn.prompt },
        { id: turn.requestId, role: 'assistant', content: turn.reply, reasoningSummary: turn.reasoningSummary, status: turn.status },
      ]);
      if (!before) shouldScroll.current = true;
      setTurns(previous => before ? [...items, ...previous].slice(0, 240) : items);
      setHistory(undefined); setHistoryOpen(false);
      if (!before) { setApplied(undefined); setEdit(false); setText(''); notify(''); showSummary(undefined); }
    } catch { if (current(ctl)) warn(t.failed); }
    finally { end(ctl); }
  }
  function reset() {
    setEdit(false); setOutgoing(''); showSummary(undefined);
    resumed.current = undefined; retry.current = undefined; setEarly(undefined); setReadOnly(false);
    setHistory(undefined); setHistoryOpen(false); setTurns([]); setPending(undefined); setApplied(undefined); setText(''); warn(''); notify('');
  }
  function dismiss() {
    cancel();
    patch(pending?.request, 'cancelled');
    close();
  }
  function back() {
    Keyboard.dismiss();
    if (menuOpen) { setMenuOpen(false); return; }
    if (historyOpen) { cancel(); setHistoryOpen(false); warn(''); return; }
    dismiss();
  }
  const nativeBack = useEffectEvent(() => { back(); return true; });
  useEffect(() => {
    const handler = BackHandler.addEventListener('hardwareBackPress', nativeBack);
    return () => handler.remove();
  }, []);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (heading.current) AccessibilityInfo.sendAccessibilityEvent(heading.current, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, [historyOpen]);
  function reuse(turn: Turn, immediately: boolean) {
    const next = replayQuestion(turn, { locked, readOnly, draft: text });
    if (!next || !valid || active.current) return;
    retry.current = undefined;
    setEdit(next.allowEdits); setText(next.prompt); warn(''); notify('');
    if (immediately) void send(undefined, next.prompt);
    else requestAnimationFrame(() => composer.current?.focus());
  }
  const valid = (!!cloud && provider === 'cloud') || (!!profile && provider === 'device');
  const locked = busy || !!pending;
  const selectedScope = editor.selection.length ? t.selection : t.sheet;
  const sendHint = [provider === 'cloud' ? t.cloud : t.device, selectedScope].join(' · ');
  const footer = valid && !readOnly && !historyOpen && !menuOpen ? <View style={{ gap: 4 }}>
    {busy && !outgoing && <Text accessibilityLiveRegion="polite" style={s.small}>{t.working}</Text>}
    {!!error && <Text accessibilityRole="alert" style={[s.small, { color: colors.red }]}>{error}</Text>}
    <View style={[s.row, { gap: 4, alignItems: 'flex-end', backgroundColor: colors.field, borderRadius: 26, padding: 5 }]}>
      <IconAction testID="ai-chat-mode" label={edit ? t.edit : t.ask} hint={edit ? t.switchAsk : t.switchEdit}
        icon={edit ? 'edit-3' : 'message-circle'} caption={edit ? t.editShort : t.ask} active={edit} disabled={locked}
        action={() => { retry.current = undefined; setEdit(!edit); }} />
      <TextInput testID="ai-chat-input" ref={composer} accessibilityLabel={t.composer} value={outgoing ? '' : text} multiline
        editable={!locked} placeholder={t.composer} placeholderTextColor={colors.dim}
        style={[s.input, { flex: 1, minWidth: 0, minHeight: 0, height: outgoing ? 44 : input.height, paddingHorizontal: 7, backgroundColor: 'transparent', borderWidth: 0,
          paddingVertical: 8, lineHeight: 22, textAlignVertical: 'top' }]}
        maxLength={4000} scrollEnabled={input.scroll} onContentSizeChange={event => {
          if (text && !outgoing) setContentHeight(Math.ceil(event.nativeEvent.contentSize.height));
        }} onChangeText={value => { retry.current = undefined; setText(value); }} />
      {busy ? <IconAction testID="ai-chat-cancel" label={t.cancelling} icon="x-circle" action={cancel} />
        : <IconAction testID="ai-chat-send" label={retry.current ? t.retry : t.send} hint={sendHint}
          icon="arrow-up" primary disabled={!text.trim() || !!pending} action={() => void send(retry.current)} />}
    </View>
  </View> : undefined;
  const historyAvailable = !!cloud && provider === 'cloud';
  return <KeyboardAvoidingView testID="ai-chat-page" style={s.page} behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top : 0}>
    <View onAccessibilityEscape={back} style={[s.page, { alignSelf: 'center', width: '100%', maxWidth: 780 }]}>
      <View style={[s.row, { gap: 6, paddingHorizontal: 12, paddingVertical: 8 }]}>
        <IconAction testID={historyOpen ? 'ai-chat-history-back' : 'ai-chat-back'}
          label={menuOpen || historyOpen ? t.back : t.backEditor} icon="chevron-left" action={back} />
        <View style={{ flex: 1, minWidth: 0, paddingLeft: 4 }}>
          <Text ref={heading} accessibilityRole="header" numberOfLines={1} style={s.h2}>{historyOpen ? t.history : t.title}</Text>
          <Text numberOfLines={1} style={s.small}>{editor.doc.title}</Text>
        </View>
        {!historyOpen && !menuOpen && historyAvailable && <IconAction testID="ai-chat-history" label={t.history}
          icon="clock" disabled={locked || !!text.trim()} action={() => {
            Keyboard.dismiss(); setHistoryOpen(true); setHistory(undefined); void list(1);
          }} />}
        {!historyOpen && !menuOpen && !!turns.length && <IconAction testID="ai-chat-new" label={t.new} icon="edit"
          disabled={locked || !!text.trim()} action={reset} />}
        {!historyOpen && <IconAction testID="ai-chat-menu" label={t.menu} icon={menuOpen ? 'chevron-up' : 'more-horizontal'}
          expanded={menuOpen} action={() => { Keyboard.dismiss(); setMenuOpen(!menuOpen); }} />}
      </View>
      <ScrollView ref={transcript} testID="ai-chat-transcript" style={{ flex: 1 }} keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'} contentContainerStyle={{ padding: 16, gap: 10, flexGrow: 1 }}
        onContentSizeChange={() => {
          if (shouldScroll.current && !historyOpen && !menuOpen) {
            transcript.current?.scrollToEnd({ animated: false });
            shouldScroll.current = false;
          }
        }}>
    {menuOpen ? <View style={[s.card, { gap: 6, alignSelf: 'flex-end', width: '100%', maxWidth: 350 }]}>
      {!!cloud && <Choice testID="ai-chat-cloud" selected={provider === 'cloud'} label={t.cloud} icon={provider === 'cloud' ? 'check-circle' : 'cloud'}
        disabled={locked || !!text.trim()} action={() => { if (provider !== 'cloud') { reset(); setProvider('cloud'); } setMenuOpen(false); }} />}
      {!!profile && <Choice testID="ai-chat-device" selected={provider === 'device'} label={t.device} icon={provider === 'device' ? 'check-circle' : 'smartphone'}
        disabled={locked || !!text.trim()} action={() => { if (provider !== 'device') { reset(); setProvider('device'); } setMenuOpen(false); }} />}
      {valid && <>
        <Text style={s.small}>{t.scopePreview}: {selectedScope}</Text>
        {provider === 'cloud' && <Text style={s.small}>{t.accountLog}</Text>}
      </>}
    </View> : historyOpen ? <View style={[s.card, { gap: 6 }]}>
      {busy && <Text style={s.small} accessibilityLiveRegion="polite">{t.working}</Text>}
      {!busy && history?.length === 0 && <Text style={s.small}>{t.empty}</Text>}
      {history?.map(item => <Choice key={item.uid} label={t.resume + ' · ' + item.title} icon="message-circle"
        disabled={busy} action={() => void load(item.uid)} />)}
      {more && !!history && <Choice label={t.more} icon="chevrons-down" disabled={busy} action={() => void list(page + 1)} />}
      {!!error && !history && <Choice label={t.retry} icon="refresh-cw" disabled={busy} action={() => void list(1)} />}
    </View> : <>
      {!valid && <Text style={s.small}>{provider === 'cloud' ? t.cloudSetup : t.deviceSetup}</Text>}
      {valid && !turns.length && !outgoing && <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 }}>
        <View style={{ backgroundColor: colors.tint, padding: 16, borderRadius: 32 }}>
          <Feather name="zap" color={colors.accent} size={26} />
        </View>
        <Text style={[s.h2, { textAlign: 'center' }]}>{t.greeting}</Text>
        <Text style={[s.small, { textAlign: 'center' }]}>{sendHint}</Text>
      </View>}
      {!!turns.length && <View style={{ gap: 8 }}>
        {early != null && resumed.current && <Choice label={t.older} icon="chevrons-up" disabled={busy} action={() => {
          if (resumed.current) void load(resumed.current.uid, early);
        }} />}
        {turns.map(turn => {
          const user = turn.role === 'user';
          const state = turn.status && ({ applied: t.changed, ready: '', cancelled: t.inactive,
            pending_confirmation: t.inactive, failed: t.failed, running: t.working })[turn.status];
          return <View key={turn.id} style={{ alignSelf: user ? 'flex-end' : 'flex-start',
            maxWidth: user ? '89%' : '96%', alignItems: user ? 'flex-end' : 'flex-start', gap: 4 }}>
            {!user && !!turn.reasoningSummary && <>
              <Pressable testID={'ai-chat-summary-' + turn.id} accessibilityRole="button"
                accessibilityState={{ expanded: summary === turn.id }}
                onPress={() => showSummary(open => open === turn.id ? undefined : turn.id)}
                style={[s.row, { minHeight: 44, gap: 5 }]}>
                <Feather name={summary === turn.id ? 'chevron-down' : 'chevron-right'} color={colors.dim} size={16} />
                <Text style={s.small}>{t.summary}</Text>
              </Pressable>
              {summary === turn.id && <Text selectable style={[s.small, { paddingLeft: 12, borderLeftColor: colors.hairline,
                borderLeftWidth: 2, marginBottom: 5 }]}>{turn.reasoningSummary}</Text>}
            </>}
            {!!turn.content && <View testID={user ? 'ai-chat-question' : 'ai-chat-reply'}
              style={{ backgroundColor: user ? colors.tint : colors.card, paddingHorizontal: 16, paddingVertical: 12,
                borderRadius: 21, borderBottomLeftRadius: user ? 21 : 6, borderBottomRightRadius: user ? 6 : 21 }}>
              <Text selectable style={[s.body, { lineHeight: 24 }]}>{turn.content}</Text>
            </View>}
            {!!state && <Text style={s.small}>{state}</Text>}
            {user && valid && !readOnly && <View style={[s.row, { gap: 4 }]}>
              <IconAction testID={'ai-chat-edit-' + turn.id} icon="edit-2" label={t.editQuestion}
                disabled={locked || !!text.trim()} action={() => reuse(turn, false)} />
              <IconAction testID={'ai-chat-reask-' + turn.id} icon="refresh-cw" label={t.reask} hint={sendHint}
                disabled={locked || !!text.trim()} action={() => reuse(turn, true)} />
            </View>}
          </View>;
        })}
      </View>}
      {!!outgoing && <>
        <View testID="ai-chat-outgoing" style={{ alignSelf: 'flex-end', maxWidth: '89%', backgroundColor: colors.tint,
          paddingHorizontal: 16, paddingVertical: 12, borderRadius: 21, borderBottomRightRadius: 6 }}>
          <Text style={[s.body, { lineHeight: 24 }]}>{outgoing}</Text>
        </View>
        <Text accessibilityLiveRegion="polite" style={s.small}>{t.working}</Text>
      </>}
      {!!pending && <View style={[s.card, { gap: 8 }]}>
        <Text accessibilityRole="header" style={s.h2}>{t.deleted}</Text>
        <Text style={s.body}>{t.count}: {pending.plan.deletedTopics}</Text>
        <Text style={s.small}>{[
          [t.addition, pending.plan.counts.add], [t.rename, pending.plan.counts.rename],
          [t.move, pending.plan.counts.move], [t.remove, pending.plan.counts.delete],
        ].filter(([, count]) => count).map(([label, count]) => label + ': ' + count).join(' · ')}</Text>
        {pending.deleted.map((title, i) => <Text style={s.body} key={i}>• {title}</Text>)}
        <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>
          <BrandButton label={t.apply} testID="ai-chat-confirm" icon="check" action={() => apply(pending, true)} />
          <Choice label={t.skip} icon="x" action={() => { patch(pending.request, 'cancelled'); setPending(undefined); }} />
        </View>
      </View>}
      {!!notice && <Text style={s.body} accessibilityLiveRegion="polite">{notice}</Text>}
      {applied != null && editor.revision === applied && <Choice testID="ai-chat-undo" label={t.undo} icon="rotate-ccw"
        action={() => { if (session.store.getState().revision === applied) session.store.getState().undo(); setApplied(undefined); notify(''); }} />}
      {readOnly && <Text style={s.body}>{t.readonly}</Text>}
    </>}
    {!footer && !!error && <Text accessibilityRole="alert" style={[s.small, { color: colors.red }]}>{error}</Text>}
      </ScrollView>
      {footer && <View style={{ paddingHorizontal: 12, paddingVertical: 8 }}>{footer}</View>}
    </View>
  </KeyboardAvoidingView>;
}
