import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { LoadingState } from '@/components/ui/loading-state';
import { TextField } from '@/components/ui/input';
import { api } from '@/lib/api/client';
import { adminGooglePath } from '@/lib/api/google-oauth';

type Settings = { enabled: boolean; available: boolean; configuredSecret: boolean; clientId: string; callback: string };
export function GoogleOAuthPanel() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const settings = useQuery({ queryKey: ['google-oauth-admin'], queryFn: () => api.get<Settings>(adminGooglePath), retry: false });
  const [draft, edit] = useState<{ enabled: boolean; clientId: string; secret: string }>();
  const [copied, copyState] = useState(false);
  const value = draft ?? { enabled: !!settings.data?.enabled, clientId: settings.data?.clientId ?? '', secret: '' };
  const mutation = useMutation({
    mutationFn: () => api.put<Settings>(adminGooglePath, { enabled: value.enabled, clientId: value.clientId.trim(),
      ...(value.secret ? { secret: value.secret } : {}) }),
    onSuccess: data => {
      client.setQueryData(['google-oauth-admin'], data);
      edit(undefined);
      void client.invalidateQueries({ queryKey: ['google-oauth-availability'] });
    },
  });
  const callback = settings.data?.callback || '';
  return <div className="space-y-3 py-4">
    <h2 className="font-semibold">{t('googleOAuth.title')}</h2>
    {settings.isPending ? <LoadingState /> : settings.isError ?
      <Button variant="outline" onClick={() => void settings.refetch()}>{t('common.retry')}</Button> :
      <form autoComplete="off" className="max-w-2xl space-y-4" onSubmit={e => { e.preventDefault(); mutation.mutate(); }}>
        <label className="flex gap-2 items-center"><input type="checkbox" checked={value.enabled} disabled={mutation.isPending}
          onChange={e => edit({ ...value, enabled: e.target.checked })} />{t('googleOAuth.enable')}</label>
        <TextField label={t('googleOAuth.clientId')} value={value.clientId} disabled={mutation.isPending} maxLength={256}
          onChange={e => edit({ ...value, clientId: e.target.value })} />
        <TextField label={t('googleOAuth.secret')} placeholder={settings.data?.configuredSecret ? t('googleOAuth.secretStored') : ''}
          type="password" autoComplete="new-password" value={value.secret} disabled={mutation.isPending} maxLength={512}
          onChange={e => edit({ ...value, secret: e.target.value })} />
        <TextField label={t('googleOAuth.callback')} readOnly value={callback} />
        <p className="text-sm text-muted-foreground">{t('googleOAuth.callbackHint')}</p>
        {callback.startsWith('https://') && <Button type="button" variant="outline" onClick={() => {
          void navigator.clipboard?.writeText(callback).then(() => copyState(true)).catch(() => copyState(false));
        }}>{copied ? t('googleOAuth.copied') : t('googleOAuth.copy')}</Button>}
        {mutation.isError && <p role="alert">{t('googleOAuth.failed')}</p>}
        {mutation.isSuccess && !draft && <p role="status">{t('googleOAuth.saved')}</p>}
        <Button type="submit" loading={mutation.isPending} disabled={!draft}>{t('common.save')}</Button>
      </form>}
  </div>;
}
