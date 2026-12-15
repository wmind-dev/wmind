import { useEffect, useState } from 'react';
import { Keyboard, Pressable, Text, TextInput, View } from 'react-native';
import { BrandButton, GlassAlert, useUI } from '../ui';
import { cloudStrings } from '../cloudStrings';
import { CloudError, type CloudClient, type ErrorCode } from '../cloud/client';
import { BrandingLoader } from '../BrandingLoader';
import { ProtocolChoice, SettingSwitch } from './ProtocolChoice';
import { editSettings, efforts, protocolChange, loadSiteAI, settingsProblem, type Draft, type SiteAI } from './server';

const copy = {
  zh: {
    status: '服务器 AI', enable: '启用 AI', members: '模型由服务器管理员统一设置。',
    scope: '管理员设置会影响此服务器上的所有用户。密钥加密保存在服务器，不保存在手机上。',
    url: '服务地址（兼容 OpenAI）', model: '模型名称', key: 'API 密钥', keep: '已设置，留空保留原密钥',
    clear: '删除服务器密钥', effort: '推理力度', auto: '模型默认',
    invalid: '请检查服务地址、模型名称和密钥的格式及长度。',
    required: '启用前请填写服务地址、模型名称和密钥。',
    replace: '更换服务地址时，必须填写新密钥，或关闭 AI 并删除原密钥。',
    http: 'HTTP 不加密。仅在可信内网使用，否则密钥和生成内容可能泄露。',
    save: '保存全站设置', remove: '本次保存将删除服务器上的 AI 密钥。',
  },
  en: {
    status: 'Server AI', enable: 'Enable AI', members: 'Your server administrator configures the model.',
    scope: 'Changes apply to everyone on this server. Keys are encrypted on the server, not saved on this phone.',
    url: 'Base URL (OpenAI compatible)', model: 'Model name', key: 'API key', keep: 'Configured. Leave blank to keep it.',
    clear: 'Remove key from server', effort: 'Reasoning effort', auto: 'Model default',
    invalid: 'Check the format and length of the URL, model name and API key.',
    required: 'A URL, model name and API key are required to enable AI.',
    replace: 'For a new endpoint, enter a new key or disable AI and remove the old key.',
    http: 'HTTP is unencrypted. Outside a trusted private network the key and prompts could be exposed.',
    save: 'Save for all users', remove: 'This will delete the server’s API key.',
  },
};

type Props = {
  client: CloudClient;
  generate: () => void;
  save: (initial: SiteAI, draft: Draft) => void;
};

export function ServerSettings({ client, generate, save }: Props) {
  const { s, lang, colors } = useUI();
  const t = cloudStrings[lang];
  const a = copy[lang];
  const [status, setStatus] = useState<SiteAI>();
  const [error, setError] = useState<ErrorCode>();
  const [retry, setRetry] = useState(0);
  const generation = client.generation;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setError(undefined);
    setStatus(undefined);
    void loadSiteAI(client, signal).then(data => {
      if (!signal.aborted) setStatus(data);
    }).catch(e => {
      if (!signal.aborted) setError(e instanceof CloudError ? e.code : 'network');
    });
    return () => controller.abort();
  }, [client, generation, retry]);

  if (error) return <>
    <Text accessibilityRole="alert" style={[s.body, { color: colors.red }]}>{t[error]}</Text>
    <BrandButton label={t.retry} icon="refresh-cw" action={() => setRetry(n => n + 1)} />
  </>;
  if (!status || status.generation !== generation) return <BrandingLoader label={t.working} size="small" />;
  const identity = client.identity();
  if (!identity) return <Text style={s.body}>{t.reauth}</Text>;
  if (status.admin) return <AdminForm initial={status} server={identity.server} save={save} generate={generate} />;
  return <>
    <Text style={s.body}>{a.status} · {status.enabled ? t.enabled : t.disabled}</Text>
    <Text style={s.small}>{status.enabled ? a.members : t.aiUnavailable}</Text>
    {status.enabled && <BrandButton label={t.ai} icon="zap" action={generate} />}
  </>;
}

function AdminForm({ initial, server, save, generate }: Omit<Props, 'client'> & {
  initial: Extract<SiteAI, { admin: true }>; server: string;
}) {
  const { s, colors, lang } = useUI();
  const t = cloudStrings[lang];
  const a = copy[lang];
  const [draft, setDraft] = useState(() => editSettings(initial));
  const update = (changes: Partial<Draft>) => setDraft(v => ({ ...v, ...changes }));
  const dirty = draft.model !== initial.model || draft.baseUrl !== initial.baseUrl || draft.enabled !== initial.enabled
    || draft.protocol !== initial.protocol || !!draft.reasoningSummary !== !!initial.reasoningSummary
    || draft.reasoningEffort !== initial.reasoningEffort || !!draft.apiKey || draft.clearApiKey;
  const problem = settingsProblem(initial, draft);
  const http = /^http:\/\//i.test(draft.baseUrl.trim()) && (draft.enabled || !!draft.apiKey);
  function field(key: 'baseUrl' | 'model' | 'apiKey', label: string, placeholder: string) {
    return <View style={{ gap: 5 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput testID={'ai-' + key} style={s.input} autoComplete="off" importantForAutofill="no"
        accessibilityLabel={label} autoCapitalize="none" autoCorrect={false} spellCheck={false}
        keyboardType={key === 'baseUrl' ? 'url' : 'default'} secureTextEntry={key === 'apiKey'}
        placeholder={placeholder} placeholderTextColor={colors.dim} selectionColor={colors.accent}
        value={draft[key]} onChangeText={value => update({ [key]: value,
          ...(key === 'baseUrl' && draft.protocol ? protocolChange(value, draft) : {}) })} />
    </View>;
  }
  function confirmSave() {
    Keyboard.dismiss();
    const detail = [server, a.scope, draft.baseUrl.trim(), http && a.http, draft.clearApiKey && a.remove].filter(Boolean).join('\n');
    GlassAlert.alert(a.save, detail, [{ text: t.cancel, style: 'cancel' }, {
      text: a.save, style: draft.clearApiKey ? 'destructive' : 'default', onPress: () => save(initial, draft),
    }]);
  }
  return <>
    {initial.enabled && !dirty && <BrandButton label={t.ai} icon="zap" action={generate} />}
    <SettingSwitch label={a.enable} checked={draft.enabled} change={enabled => {
      if (enabled) update({ enabled, clearApiKey: false });
      else setDraft({ ...editSettings(initial), enabled: false });
    }} />
    {initial.apiKeySet && !draft.enabled && <SettingSwitch label={a.clear} checked={draft.clearApiKey}
      change={clearApiKey => update({ clearApiKey, apiKey: '' })} />}
    {draft.enabled && <>
      {draft.protocol && <ProtocolChoice value={draft} change={update} />}
      {field('baseUrl', a.url, 'https://api.openai.com/v1')}
      {http && <Text style={[s.small, { color: colors.red }]}>{a.http}</Text>}
      {field('model', a.model, a.model)}
      {!draft.clearApiKey && field('apiKey', a.key, initial.apiKeySet ? a.keep : a.key)}
      <Text style={s.label}>{a.effort}</Text>
      <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>
        {efforts.map(value => {
          const selected = draft.reasoningEffort === value;
          return <Pressable key={value} accessibilityRole="radio" accessibilityState={{ checked: selected }}
            accessibilityLabel={value || a.auto} onPress={() => update({ reasoningEffort: value })}
            style={{ justifyContent: 'center', paddingHorizontal: 14, minHeight: 44, borderRadius: 22,
              backgroundColor: selected ? colors.accent : colors.field }}>
            <Text style={[s.body, { color: selected ? colors.onAccent : colors.ink }]}>{value || a.auto}</Text>
          </Pressable>;
        })}
      </View>
    </>}
    {dirty && problem && <Text accessibilityRole="alert" style={[s.small, { color: colors.red }]}>{a[problem]}</Text>}
    <BrandButton testID="ai-save-settings" label={a.save} icon="save" disabled={!dirty || !!problem} action={confirmSave} />
  </>;
}
