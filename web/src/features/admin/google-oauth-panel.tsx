import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { LoadingState } from '@/components/ui/loading-state';
import { TextField } from '@/components/ui/input';
import { Panel } from '@/components/ui/panel';
import { Switch } from '@/components/ui/switch';
import { api } from '@/lib/api/client';
import { adminOAuthPath, oauthCopy, providerCallback, providerPatch, type OAuthProvider } from '@/lib/api/google-oauth';

type Settings = { enabled: boolean; available: boolean; configuredSecret: boolean; clientId: string; callback: string };
type Draft = { enabled: boolean; clientId: string; secret: string };
export function GoogleOAuthPanel({ provider, onReviewSite }: { provider: OAuthProvider; onReviewSite: () => void }) {
  const { t } = useTranslation();
  const copy = oauthCopy(provider);
  const client = useQueryClient();
  const key = [provider + '-oauth-admin'];
  const settings = useQuery({ queryKey: key, queryFn: () => api.get<Settings>(adminOAuthPath(provider)), retry: false });
  const [draft, edit] = useState<Draft>();
  const [copied, copyState] = useState(false);
  const storedId = settings.data?.clientId ?? '';
  const value = draft ?? { enabled: !!settings.data?.enabled, clientId: storedId, secret: '' };
  const { address, trusted } = providerCallback(provider, settings.data?.callback ?? '', window.location.origin);
  const mutation = useMutation({
    mutationFn: () => api.put<Settings>(adminOAuthPath(provider), providerPatch(value, storedId)),
    onSuccess: data => {
      client.setQueryData(key, data);
      edit(undefined);
      void client.invalidateQueries({ queryKey: [provider + '-oauth-availability'] });
    },
  });
  const canReuse = settings.data?.configuredSecret && storedId === value.clientId.trim();
  const dirty = value.enabled !== !!settings.data?.enabled ||
    (value.enabled && (storedId !== value.clientId.trim() || !!value.secret));
  const update = (patch: Partial<Draft>) => {
    mutation.reset();
    edit({ ...value, ...patch });
  };
  return <Panel>
    {settings.isPending ? <LoadingState /> : settings.isError ?
      <Button variant="outline" onClick={() => void settings.refetch()}>{t('common.retry')}</Button> :
      <form autoComplete="off" className="space-y-4" onSubmit={e => {
        e.preventDefault();
        if (trusted && dirty && !mutation.isPending) mutation.mutate();
      }}>
        <Switch checked={value.enabled} disabled={mutation.isPending} label={t(copy + '.enable')}
          onCheckedChange={enabled => update({ enabled, ...(!enabled ? { clientId: storedId, secret: '' } : {}) })} />
        {value.enabled && <div className="space-y-4 border-t border-border/60 pt-4">
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <TextField label={t(copy + '.callback')} readOnly spellCheck={false} value={address} onFocus={e => e.currentTarget.select()} />
            </div>
            {trusted && <Button type="button" variant="outline" onClick={() => {
              void navigator.clipboard?.writeText(address).then(() => copyState(true)).catch(() => copyState(false));
            }}>{copied ? t(copy + '.copied') : t(copy + '.copy')}</Button>}
          </div>
          <fieldset disabled={!trusted || mutation.isPending} className="grid gap-4 sm:grid-cols-2">
            <TextField label={t(copy + '.clientId')} value={value.clientId} required maxLength={256}
              onChange={e => update({ clientId: e.target.value })} />
            <TextField label={t(copy + '.secret')} placeholder={canReuse ? t(copy + '.secretStored') : ''}
              type="password" autoComplete="new-password" value={value.secret} required={!canReuse} maxLength={512}
              onChange={e => update({ secret: e.target.value })} />
          </fieldset>
        </div>}
        {!trusted && (value.enabled || dirty) && <div className="flex flex-wrap items-center gap-2">
          <p role="status" className="text-sm text-muted-foreground">{t('oauthAdmin.checkOrigin')}</p>
          <Button type="button" variant="outline" size="sm" onClick={onReviewSite}>{t('oauthAdmin.reviewSite')}</Button>
        </div>}
        {mutation.isError && <p role="alert" className="text-sm text-destructive">{t(copy + '.failed')}</p>}
        {mutation.isSuccess && !draft && <p role="status" className="text-sm text-muted-foreground">{t(copy + '.saved')}</p>}
        {trusted && dirty && <div className="flex justify-end">
          <Button type="submit" loading={mutation.isPending}>{t('common.save')}</Button>
        </div>}
      </form>}
  </Panel>;
}
