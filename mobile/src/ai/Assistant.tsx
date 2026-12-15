import { type ComponentRef, useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import Feather from '@expo/vector-icons/Feather';
import { useStore } from 'zustand';
import { AIEditRejected, captureAIEdit, prepareAIEdit, type AIEditSnapshot } from '@/editor/commands/ai-edit';
import { useAssistantCloud } from '../Cloud';
import { BrandButton, Panel, useUI, type Icon } from '../ui';
import type { Session } from '../library';
import { validPrompt } from './document';
import { chatCopy } from './chatCopy';
import { composerHeight } from './composerLayout';
import { localAI } from './native';
import type { AIProfile } from './standalone';
import { editTurn, listEditSessions, loadEditSession, markEdit, openEditSession, type EditHistory,
  type EditSession, type OutboundEdit } from './editCloud';
import type { ChatText, EditReply } from './editReply';

type Cloud = NonNullable<ReturnType<typeof useAssistantCloud>>;
type Turn = { id: string; role: ChatText['role']; content: string; status?: EditHistory['status'] };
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
      backgroundColor: pressed ? colors.pressed : primary && !disabled ? colors.accent : active ? colors.tint : colors.field,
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

  const identityTag = cloud && cloud.client.identity()?.server + '|' + cloud.client.identity()?.uid + '|' + cloud.generation;
  useEffect(() => {
    life.current = true;
    void localAI.profile().then(p => { if (life.current) setProfile(p); }).catch(() => {});
    return () => { life.current = false; active.current?.abort(); };
  }, []);

  useEffect(() => {
    if (provider !== 'cloud') return;
    active.current?.abort();
    active.current = null;
    setBusy(false); setText(''); setTurns([]); setPending(undefined); setHistory(undefined); setHistoryOpen(false); setMenuOpen(false);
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
    if (active.current === ctl) { active.current = null; if (life.current) setBusy(false); }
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
  async function send(repeat?: Request) {
    if (pending || readOnly) return;
    const ctl = take();
    if (!ctl) return;
    notify('');
    let request = repeat;
    try {
      const prompt = repeat?.body.prompt ?? validPrompt(text);
      if ([...prompt].length > 4000) throw Error('prompt limit');
      const state = session.store.getState();
      const snapshot = repeat?.snapshot ?? captureAIEdit(state.doc, state.sheetId, state.selection, state.revision);
      if (!sameSnapshot(snapshot, repeat?.cloud)) { warn(t.stale); retry.current = undefined; return; }
      const id = repeat?.body.requestId ?? randomUUID();
      if (provider === 'cloud' && cloud) {
        if (!request) {
          const saved = resumed.current ?? await openEditSession(cloud.client, cloud.mapUid, snapshot.context.sheetId,
            snapshot.doc.title, ctl.signal);
          if (!current(ctl) || !sameSnapshot(snapshot, cloud)) return;
          if (saved.mapUid !== cloud.mapUid || saved.sheetId !== snapshot.context.sheetId) { warn(t.stale); return; }
          resumed.current = saved;
          request = { cloud, session: saved, snapshot, body: { context: snapshot.context, prompt, allowEdits: edit, requestId: id,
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
          { id, role: 'assistant', content: result.reply }]);
        setText('');
        accept(result, snapshot, request.body.allowEdits, request);
      } else if (provider === 'device' && profile) {
        const result = await localAI.edit(profile, snapshot.context, turns, prompt, edit, ctl.signal);
        if (!current(ctl)) return;
        shouldScroll.current = true;
        setTurns(previous => [...previous, { id: id + ':u', role: 'user', content: prompt },
          { id, role: 'assistant', content: result.reply }]);
        setText('');
        accept(result, snapshot, edit);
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
        { id: turn.requestId, role: 'assistant', content: turn.reply, status: turn.status },
      ]);
      if (!before) shouldScroll.current = true;
      setTurns(previous => before ? [...items, ...previous].slice(0, 240) : items);
      setHistory(undefined); setHistoryOpen(false);
      if (!before) setApplied(undefined);
    } catch { if (current(ctl)) warn(t.failed); }
    finally { end(ctl); }
  }
  function reset() {
    resumed.current = undefined; retry.current = undefined; setEarly(undefined); setReadOnly(false);
    setHistory(undefined); setHistoryOpen(false); setTurns([]); setPending(undefined); setApplied(undefined); setText(''); warn(''); notify('');
  }
  function dismiss() {
    cancel();
    patch(pending?.request, 'cancelled');
    close();
  }
  const valid = (!!cloud && provider === 'cloud') || (!!profile && provider === 'device');
  const locked = busy || !!pending;
  const selectedScope = editor.selection.length ? t.selection : t.sheet;
  const sendHint = [provider === 'cloud' ? t.cloud : t.device, selectedScope].join(' · ');
  const footer = valid && !readOnly && !historyOpen && !menuOpen ? <View style={{ gap: 4 }}>
    {busy && <Text accessibilityLiveRegion="polite" style={s.small}>{t.working}</Text>}
    {!!error && <Text accessibilityRole="alert" style={[s.small, { color: colors.red }]}>{error}</Text>}
    <View style={[s.row, { gap: 6, alignItems: 'flex-end' }]}>
      <IconAction testID="ai-chat-mode" label={edit ? t.edit : t.ask} hint={edit ? t.switchAsk : t.switchEdit}
        icon={edit ? 'edit-3' : 'message-circle'} caption={edit ? t.editShort : t.ask} active={edit} disabled={locked}
        action={() => { retry.current = undefined; setEdit(!edit); }} />
      <TextInput testID="ai-chat-input" accessibilityLabel={t.composer} value={text} multiline
        editable={!locked} placeholder={t.composer} placeholderTextColor={colors.dim}
        style={[s.input, { flex: 1, minWidth: 0, minHeight: 0, height: input.height, paddingHorizontal: 10,
          paddingVertical: 8, lineHeight: 22, textAlignVertical: 'top' }]}
        maxLength={4000} scrollEnabled={input.scroll} onContentSizeChange={event => {
          if (text) setContentHeight(Math.ceil(event.nativeEvent.contentSize.height));
        }} onChangeText={value => { retry.current = undefined; setText(value); }} />
      {busy ? <IconAction testID="ai-chat-cancel" label={t.cancelling} icon="x-circle" action={cancel} />
        : <IconAction testID="ai-chat-send" label={retry.current ? t.retry : t.send} hint={sendHint}
          icon="send" primary disabled={!text.trim() || !!pending} action={() => void send(retry.current)} />}
    </View>
  </View> : undefined;
  return <Panel title={t.title} close={dismiss} footer={footer} scrollRef={transcript}
    onBodyContentSizeChange={() => {
      if (shouldScroll.current && !historyOpen && !menuOpen) {
        transcript.current?.scrollToEnd({ animated: false });
        shouldScroll.current = false;
      }
    }} headerAction={<IconAction testID="ai-chat-menu" label={t.menu} icon={menuOpen ? 'chevron-up' : 'more-horizontal'}
      expanded={menuOpen} action={() => { Keyboard.dismiss(); setMenuOpen(!menuOpen); }} />}>
    {menuOpen ? <View style={[s.card, { gap: 6, alignSelf: 'flex-end', width: '100%', maxWidth: 350 }]}>
      {!!cloud && <Choice testID="ai-chat-cloud" selected={provider === 'cloud'} label={t.cloud} icon={provider === 'cloud' ? 'check-circle' : 'cloud'}
        disabled={locked} action={() => { if (provider !== 'cloud') { reset(); setProvider('cloud'); } setMenuOpen(false); }} />}
      {!!profile && <Choice testID="ai-chat-device" selected={provider === 'device'} label={t.device} icon={provider === 'device' ? 'check-circle' : 'smartphone'}
        disabled={locked} action={() => { if (provider !== 'device') { reset(); setProvider('device'); } setMenuOpen(false); }} />}
      {!!cloud && provider === 'cloud' && <Choice testID="ai-chat-history" label={t.history} icon="clock"
        disabled={locked} action={() => { setMenuOpen(false); setHistoryOpen(true); setHistory(undefined); void list(1); }} />}
      {!!turns.length && <Choice label={t.new} icon="file-plus" disabled={locked} action={() => { reset(); setMenuOpen(false); }} />}
      {valid && <>
        <Text style={s.small}>{t.scopePreview}: {selectedScope}</Text>
        {provider === 'cloud' && <Text style={s.small}>{t.accountLog}</Text>}
      </>}
    </View> : historyOpen ? <View style={[s.card, { gap: 6 }]}>
      <Choice testID="ai-chat-history-back" label={t.back} icon="arrow-left" action={() => {
        cancel(); setHistoryOpen(false); warn('');
      }} />
      <Text accessibilityRole="header" style={s.h2}>{t.history}</Text>
      {busy && <Text style={s.small} accessibilityLiveRegion="polite">{t.working}</Text>}
      {!busy && history?.length === 0 && <Text style={s.small}>{t.empty}</Text>}
      {history?.map(item => <Choice key={item.uid} label={t.resume + ' · ' + item.title} icon="message-circle"
        disabled={busy} action={() => void load(item.uid)} />)}
      {more && !!history && <Choice label={t.more} icon="chevrons-down" disabled={busy} action={() => void list(page + 1)} />}
      {!!error && !history && <Choice label={t.retry} icon="refresh-cw" disabled={busy} action={() => void list(1)} />}
    </View> : <>
      {!valid && <Text style={s.small}>{t.setup}</Text>}
      {!!turns.length && <View style={{ gap: 8 }}>
        {early != null && resumed.current && <Choice label={t.older} icon="chevrons-up" disabled={busy} action={() => {
          if (resumed.current) void load(resumed.current.uid, early);
        }} />}
        {turns.map(turn => <View key={turn.id} style={[s.card, { backgroundColor: turn.role === 'user' ? colors.field : colors.card }]}>
          <Text style={s.label}>{turn.role === 'user' ? t.user : t.assistant}</Text>
          {!!turn.content && <Text selectable style={s.body}>{turn.content}</Text>}
          {!!turn.status && <Text style={s.small}>{({
            applied: t.changed, ready: '', cancelled: t.skip, pending_confirmation: t.deleted, failed: t.failed, running: t.working,
          })[turn.status]}</Text>}
        </View>)}
      </View>}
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
  </Panel>;
}
