import type { InlineGuard } from './settingsInline';
import { useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, Text, TextInput, View } from 'react-native';
import type { WmindDocument } from '@/editor/model/types';
import { BrandingLoader } from '../BrandingLoader';
import { CloudError, type ErrorCode } from '../cloud/client';
import { cloudStrings } from '../cloudStrings';
import { BrandButton, GlassAlert, Panel, useUI } from '../ui';
import { localCopy } from './copy';
import { promptLimit } from './document';
import { localAI } from './native';
import { AIPreview } from './Preview';
import { ProtocolChoice } from './ProtocolChoice';
import { efforts, protocolChange } from './server';
import { LocalAIError, type LocalAIErrorCode, type AIProfile, type AIProfileDraft, profileIssue } from './standalone';

type Problem = ErrorCode | LocalAIErrorCode;
const failure = (e: unknown, fallback: Problem): Problem =>
  e instanceof CloudError || e instanceof LocalAIError ? e.code : fallback;
function localError(lang: 'zh' | 'en', code: Problem) {
  const a = localCopy[lang];
  switch (code) {
    case 'providerAuth': case 'replace': case 'tooLarge': case 'changed': case 'network': case 'https': return a[code];
    default: return cloudStrings[lang][code];
  }
}

export function LocalPanel({ close, save, isNew, inlineGuard }: {
  inlineGuard?: InlineGuard; close: () => void; isNew: boolean; save: (doc: WmindDocument) => boolean;
}) {
  const { s, colors, lang } = useUI();
  const t = cloudStrings[lang];
  const a = localCopy[lang];
  const [profile, setProfile] = useState<AIProfile | null>();
  const [tab, setTab] = useState(isNew ? 'generate' : 'settings');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Problem>();
  const [note, setNote] = useState('');
  const [reload, setReload] = useState(0);
  const saving = useRef(false);
  useEffect(() => {
    if (!inlineGuard) return;
    inlineGuard.current = () => !saving.current;
    return () => { inlineGuard.current = null; };
  }, [inlineGuard]);
  useEffect(() => {
    let active = true;
    void localAI.profile().then(p => { if (active) setProfile(p); }).catch(e => {
      if (active) setError(failure(e, 'secure'));
    });
    return () => { active = false; };
  }, [reload]);
  function change(task: () => Promise<AIProfile | null>) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true); setError(undefined); setNote('');
    void task().then(next => {
      setProfile(next);
      if (next) { setNote(a.saved); if (isNew) setTab('generate'); }
    }).catch(e => setError(failure(e, 'saveFailed'))).finally(() => { saving.current = false; setBusy(false); });
  }
  const generating = !!profile && tab === 'generate';
  const edit = () => { setError(undefined); setNote(''); setTab('settings'); };
  const body = <>
    {note && <Text accessibilityLiveRegion="polite" style={s.body}>{note}</Text>}
    {error && <Text accessibilityRole="alert" style={[s.small, { color: colors.red }]}>{localError(lang, error)}</Text>}
    {profile === undefined ? error
      ? <BrandButton label={t.retry} icon="refresh-cw" action={() => { setError(undefined); setReload(n => n + 1); }} />
      : <BrandingLoader label={t.working} size="small" />
      : generating
        ? <LocalGenerate profile={profile} save={doc => { const saved = save(doc); if (saved && !isNew) setNote(t.aiSaved); return saved; }} edit={edit} />
        : <LocalForm key={profile?.revision ?? 'empty'} profile={profile} busy={busy}
            save={draft => change(() => localAI.save(profile, draft))}
            remove={() => { if (profile) change(async () => { await localAI.remove(profile); return null; }); }}
            generate={() => { setError(undefined); setNote(''); setTab('generate'); }} />}
  </>;
  if (inlineGuard) return body;
  return <Panel title={generating ? t.ai : t.aiSettings + ' · ' + a.phone} close={close} canClose={() => !saving.current}>{body}</Panel>;
}

function LocalForm({ profile, busy, save, remove, generate }: {
  profile: AIProfile | null; busy: boolean; save: (value: AIProfileDraft) => void; remove: () => void; generate: () => void;
}) {
  const { s, colors, lang } = useUI();
  const a = localCopy[lang];
  const t = cloudStrings[lang];
  const [draft, setDraft] = useState<AIProfileDraft>(() =>
    ({ protocol: profile?.protocol ?? 'chat', reasoningSummary: !!profile?.reasoningSummary,
      baseUrl: profile?.baseUrl ?? '', model: profile?.model ?? '', reasoningEffort: profile?.reasoningEffort ?? '', apiKey: '' }));
  const dirty = draft.baseUrl !== (profile?.baseUrl ?? '') || draft.model !== (profile?.model ?? '')
    || draft.protocol !== (profile?.protocol ?? 'chat') || !!draft.reasoningSummary !== !!profile?.reasoningSummary
    || !!draft.apiKey || draft.reasoningEffort !== (profile?.reasoningEffort ?? '');
  const problem = dirty ? profileIssue(profile, draft) : undefined;
  function field(name: 'baseUrl' | 'model' | 'apiKey', label: string, placeholder: string, limit: number) {
    return <View style={{ gap: 5 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput testID={'ai-local-' + name} style={s.input} editable={!busy} autoComplete="off"
        importantForAutofill="no" accessibilityLabel={label} autoCapitalize="none" autoCorrect={false} spellCheck={false}
        keyboardType={name === 'baseUrl' ? 'url' : 'default'} secureTextEntry={name === 'apiKey'} maxLength={limit}
        placeholder={placeholder} placeholderTextColor={colors.dim} selectionColor={colors.accent}
        value={draft[name]} onChangeText={value => setDraft(data => ({ ...data, [name]: value,
          ...(name === 'baseUrl' ? protocolChange(value, data) : {}) }))} />
    </View>;
  }
  return <>
    <Text style={s.small}>{a.secret}</Text>
    {profile && !dirty && !busy && <BrandButton label={t.ai} icon="zap" action={generate} />}
    <ProtocolChoice value={draft} disabled={busy} change={choice => setDraft(data => ({ ...data, ...choice }))} />
    {field('baseUrl', a.endpoint, 'https://api.openai.com/v1', 700)}
    {field('model', a.model, a.model, 200)}
    {field('apiKey', a.apiKey, profile ? a.keep : a.apiKey, 1024)}
    <Text style={s.label}>{a.effort}</Text>
    <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>
      {efforts.map(value => {
        const selected = draft.reasoningEffort === value;
        return <Pressable key={value} accessibilityRole="radio" accessibilityState={{ checked: selected, disabled: busy }}
          disabled={busy} accessibilityLabel={value || a.auto}
          onPress={() => setDraft(data => ({ ...data, reasoningEffort: value }))}
          style={{ justifyContent: 'center', paddingHorizontal: 14, minHeight: 44, borderRadius: 22,
            backgroundColor: selected ? colors.accent : colors.field }}>
          <Text style={[s.body, { color: selected ? colors.onAccent : colors.ink }]}>{value || a.auto}</Text>
        </Pressable>;
      })}
    </View>
    {!!problem && <Text style={[s.small, { color: colors.red }]}>{localError(lang, problem)}</Text>}
    {busy ? <BrandingLoader label={t.working} size="small" /> : <>
      <BrandButton testID="ai-local-save" label={a.save} icon="save" disabled={!dirty || !!problem} action={() => {
        Keyboard.dismiss(); setDraft(v => ({ ...v, apiKey: '' })); save(draft);
      }} />
      {profile && <Pressable accessibilityRole="button" testID="ai-local-remove"
        onPress={() => GlassAlert.alert(a.remove, a.removeHint, [{ text: t.cancel, style: 'cancel' },
          { text: a.remove, style: 'destructive', onPress: remove }])}
        style={[s.card, { justifyContent: 'center', minHeight: 44 }]}>
        <Text style={[s.body, { color: colors.red, textAlign: 'center' }]}>{a.remove}</Text>
      </Pressable>}
    </>}
  </>;
}

function LocalGenerate({ profile, save, edit }: {
  profile: AIProfile; save: (doc: WmindDocument) => boolean; edit: () => void;
}) {
  const { s, colors, lang } = useUI();
  const a = localCopy[lang];
  const t = cloudStrings[lang];
  const [prompt, setPrompt] = useState('');
  const [doc, setDocument] = useState<WmindDocument>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Problem>();
  const request = useRef<AbortController>(null);
  const saved = useRef(false);
  useEffect(() => () => { request.current?.abort(); request.current = null; }, []);
  function generate(text: string) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setError(undefined); setDocument(undefined);
    void localAI.generate(profile, text, controller.signal)
      .then(next => { if (request.current === controller) { setDocument(next); saved.current = false; } })
      .catch(e => { if (request.current === controller) setError(failure(e, 'aiFailed')); })
      .finally(() => { if (request.current === controller) { request.current = null; setBusy(false); } });
  }
  return <>
    <Text style={s.label}>{profile.model} · {profile.baseUrl}</Text>
    <TextInput style={[s.input, { minHeight: 100, maxHeight: 200, textAlignVertical: 'top' }]} testID="ai-local-prompt"
      multiline editable={!busy} maxLength={promptLimit} placeholder={t.aiInput} accessibilityLabel={t.aiInput}
      placeholderTextColor={colors.dim} selectionColor={colors.accent} autoComplete="off" importantForAutofill="no"
      value={prompt} onChangeText={value => { setPrompt(value); setDocument(undefined); setError(undefined); }} />
    {error && <Text accessibilityRole="alert" style={[s.small, { color: colors.red }]}>{localError(lang, error)}</Text>}
    {busy ? <>
      <BrandingLoader label={t.working} size="small" />
      <BrandButton label={t.stop} icon="x-circle" action={() => request.current?.abort()} />
    </> : <BrandButton label={t.aiSubmit} icon="zap" disabled={!prompt.trim()} testID="ai-local-generate" action={() => {
      Keyboard.dismiss();
      const text = prompt;
      GlassAlert.alert(t.aiSubmit, [profile.baseUrl, profile.model, a.hint].join('\n'), [
        { text: t.cancel, style: 'cancel' }, { text: t.aiSubmit, onPress: () => generate(text) },
      ]);
    }} />}
    {doc && <>
      <AIPreview doc={doc} />
      <BrandButton label={t.aiSave} icon="save" testID="ai-local-save-map" action={() => {
        if (saved.current) return;
        saved.current = true;
        try {
          if (!save(doc)) { saved.current = false; return; }
          setDocument(undefined); setPrompt(''); setError(undefined);
        }
        catch { saved.current = false; setError('saveFailed'); }
      }} />
    </>}
    {!busy && <Pressable accessibilityRole="button" onPress={edit} style={[s.card, { minHeight: 44 }]}>
      <Text style={[s.body, { textAlign: 'center' }]}>{a.edit}</Text>
    </Pressable>}
  </>;
}
