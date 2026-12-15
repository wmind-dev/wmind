import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { SelectField, TextField, Textarea } from '@/components/ui/input';
import { EmptyState, Panel } from '@/components/ui/panel';
import { LoadingState } from '@/components/ui/loading-state';
import { Switch } from '@/components/ui/switch';
import { siteKeys } from '@/features/site/use-site-config';
import { AI_REASONING_EFFORTS, aiApi, aiKeys, aiSettingsDraft, aiSettingsPatch, type AIConfiguration, type AIConfigurationInput, type DesktopAIAddress } from '@/features/ai/api';

import { AIHistoryPanel } from './ai-history-panel';
import { isDesktop } from '@/lib/desktop';
import { useDesktopAIConnection } from '@/features/ai/use-ai-source';

export function AISettingsPanel({ active, base }: { active: boolean; base?: string }) {
  const { t } = useTranslation();
  const connection = useDesktopAIConnection(active && !!base);
  const target = base ? connection.target : undefined;
  const key = aiKeys.configuration(target?.scope);
  const query = useQuery({
    queryKey: key,
    queryFn: () => aiApi.configuration(target),
    enabled: active && (!base || !!target),
  });
  if (base && !target && !connection.pending) return <EmptyState icon="alert" title={t('ai.loadFailed')} />;
  if (query.isError) return <EmptyState icon="alert" title={t('ai.loadFailed')}
    description={query.error.message} action={<Button size="sm" variant="outline" onClick={() => void query.refetch()}>{t('common.retry')}</Button>} />;
  if (!query.data) return <LoadingState className="min-h-64" />;
  return <div className="space-y-4">
    <AISettingsForm key={target?.scope ?? 'local'} initial={query.data} target={target} />
    {active && !base && !isDesktop() && <AIHistoryPanel />}
  </div>;
}

function AISettingsForm({ initial, target }: { initial: AIConfiguration; target?: DesktopAIAddress }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<AIConfigurationInput>(() => aiSettingsDraft(initial));
  const dirty = draft.enabled !== initial.enabled || Boolean(draft.clearApiKey) || (draft.enabled &&
    (draft.baseUrl !== initial.baseUrl || draft.model !== initial.model || draft.reasoningEffort !== (initial.reasoningEffort ?? '')
      || draft.protocol !== initial.protocol || !!draft.reasoningSummary !== !!initial.reasoningSummary || Boolean(draft.apiKey)));
  const set = <K extends keyof AIConfigurationInput>(key: K, value: AIConfigurationInput[K]) => setDraft((previous) => ({ ...previous, [key]: value }));
  const save = useMutation({ mutationFn: () => aiApi.save(aiSettingsPatch(initial, draft), target), onSuccess: (updated) => {
    queryClient.setQueryData(aiKeys.configuration(target?.scope), updated);
    void queryClient.invalidateQueries({ queryKey: siteKeys.config });
    setDraft(aiSettingsDraft(updated));
    toast.success(t('ai.saved'));
  } });
  const submit = (event: FormEvent) => { event.preventDefault(); if (dirty && !save.isPending) save.mutate(); };

  return <Panel title="AI Provider">
    <form className="space-y-5" onSubmit={submit}>
      <Switch checked={draft.enabled} onCheckedChange={enabled => setDraft({ ...aiSettingsDraft(initial), enabled })} label={t('ai.enabled')} disabled={save.isPending} />
      {draft.enabled && <>
      <fieldset disabled={save.isPending} className="grid gap-4 sm:grid-cols-2">
        <legend className="sr-only">AI Provider</legend>
        <TextField label="Base URL" aria-label="Base URL" value={draft.baseUrl} onChange={event => {
            const baseUrl = event.target.value;
            const url = baseUrl.trim().replace(/\/+$/, '');
            const protocol = !draft.protocol ? undefined : url.endsWith('/responses') ? 'responses'
              : url.endsWith('/chat/completions') ? 'chat' : draft.protocol;
            setDraft(previous => ({ ...previous, baseUrl, ...(protocol ? {
              protocol, reasoningSummary: protocol === 'responses' && previous.reasoningSummary } : {}) }));
          }} placeholder="https://api.openai.com/v1" type="url" required={draft.enabled} spellCheck={false} />
        <TextField label="API Key" aria-label="API Key" type="password" value={draft.apiKey ?? ''} onChange={(event) => set('apiKey', event.target.value)}
          autoComplete="new-password" placeholder={initial.apiKeySet ? '••••••••' : 'sk-…'} required={draft.enabled && (!initial.apiKeySet || draft.clearApiKey)} />
        <TextField label="Model" aria-label="Model" value={draft.model} onChange={(event) => set('model', event.target.value)} placeholder="gpt-4.1-mini" required={draft.enabled} spellCheck={false} />
        <SelectField label={t('ai.reasoningEffort')} hint={t('ai.reasoningHint')} value={draft.reasoningEffort}
          onChange={(value) => set('reasoningEffort', value)} disabled={save.isPending}
          options={AI_REASONING_EFFORTS.map((value) => ({ value, label: value || t('ai.reasoningOmitted') }))} />
        {draft.protocol && <SelectField label={t('ai.protocol')} value={draft.protocol} disabled={save.isPending}
          options={[{ value: 'chat', label: 'Chat Completions' }, { value: 'responses', label: 'Responses' }]}
          onChange={value => setDraft(previous => ({ ...previous, protocol: value === 'responses' ? 'responses' : 'chat',
            reasoningSummary: value === 'responses' && !!previous.reasoningSummary }))} />}
        {draft.protocol === 'responses' && <div className="self-center rounded-xl bg-muted/40 px-3 py-2.5">
          <Switch label={t('ai.reasoningSummary')} checked={!!draft.reasoningSummary} disabled={save.isPending}
            onCheckedChange={value => set('reasoningSummary', value)} />
        </div>}
      </fieldset>
      {initial.apiKeySet && <p className="text-xs text-muted-foreground">{t('ai.keyRetained')}</p>}
      <details className="rounded-xl border border-border px-3 py-2.5">
        <summary className="cursor-pointer text-sm font-medium">{t('ai.systemPrompt')}</summary>
        <Textarea aria-label={t('ai.systemPrompt')} readOnly value={initial.systemPrompt} rows={9} className="mt-3 resize-none bg-muted/35 text-xs leading-6" />
      </details>
      </>}
      {!draft.enabled && initial.apiKeySet && <Switch label={t('ai.clearKey')} checked={!!draft.clearApiKey}
        onCheckedChange={value => set('clearApiKey', value)} disabled={save.isPending} />}
      {save.isError && <p role="alert" className="text-sm text-destructive">{save.error.message}</p>}
      <div className="flex justify-end"><Button type="submit" loading={save.isPending} disabled={!dirty || save.isPending}>{t('common.save')}</Button></div>
    </form>
  </Panel>;
}
