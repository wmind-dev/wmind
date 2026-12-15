import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { api, getAccessToken } from '@/lib/api/client';
import { loginOAuthPath, oauthCopy, type OAuthProvider, oauthAuthorizationURL } from '@/lib/api/google-oauth';
import { encryptLoginPassword } from '@/lib/api/login';

export function GoogleBinding({ userUID, identifier, provider = 'google' }: { userUID: string; identifier: string; provider?: OAuthProvider }) {
  const { t } = useTranslation();
  const copy = oauthCopy(provider);
  const client = useQueryClient();
  const key = [provider + '-oauth-binding', userUID];
  const status = useQuery({ queryKey: key,
    queryFn: () => api.get<{ bound: boolean; available: boolean }>(loginOAuthPath(provider) + '/binding'), retry: false });
  const [action, setAction] = useState<'bind' | 'unbind'>();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const request = useMutation({
    mutationFn: async () => {
      if (!action) return;
      const generation = getAccessToken();
      if (!generation) throw Error("Not signed in");
      const sealed = await encryptLoginPassword(identifier, password);
      if (getAccessToken() !== generation) throw Error('Account changed');
      const result = await api.post<{ location?: string }>(loginOAuthPath(provider) + '/' + action, { ...sealed, code: code.trim() }, { retryAuth: false });
      if (getAccessToken() !== generation) throw Error('Account changed');
      if (action === 'bind') window.location.assign(oauthAuthorizationURL(provider, result.location));
    },
    onSuccess: () => {
      close();
      void client.invalidateQueries({ queryKey: key });
    },
    onError: () => { setPassword(''); setCode(''); },
  });
  function close() { setPassword(''); setCode(''); setAction(undefined); request.reset(); }
  if (!status.data?.available && !status.data?.bound) return null;
  const bound = !!status.data?.bound;
  return <section className="rounded-2xl border bg-card p-5 space-y-3">
    <h2 className="font-semibold">{t(`${copy}.title`)}</h2>
    <p className="text-sm">{t(bound ? `${copy}.bound` : `${copy}.unbound`)}</p>
    <Button variant="outline" onClick={() => setAction(bound ? 'unbind' : 'bind')}>
      {t(bound ? `${copy}.unbind` : `${copy}.bind`)}
    </Button>
    {action && <Modal open title={t(action === 'bind' ? `${copy}.bind` : `${copy}.unbind`)}
      description={t(`${copy}.reauth`)} dismissible={!request.isPending} onClose={close}>
      <form className="space-y-3 px-5 py-4" onSubmit={e => { e.preventDefault(); request.mutate(); }}>
        <TextField autoFocus label={t('common.password')} type="password" value={password} autoComplete="current-password"
          disabled={request.isPending} onChange={e => setPassword(e.target.value)} />
        <TextField label={t(`${copy}.factorIfEnabled`)} value={code} autoComplete="one-time-code" maxLength={30}
          disabled={request.isPending} onChange={e => setCode(e.target.value)} />
        {request.isError && <p role="alert">{t(`${copy}.failed`)}</p>}
        <Button type="submit" loading={request.isPending} disabled={!password}>
          {t(action === 'bind' ? `${copy}.bind` : `${copy}.unbind`)}
        </Button>
      </form>
    </Modal>}
  </section>;
}
