import { useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Badge, Panel } from '@/components/ui/panel';
import { api } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { REMOTE_API_BASE } from '@/lib/desktop';

interface SessionDevice {
  id: string;
  platform: 'web' | 'desktop' | 'mobile';
  device: string;
  createdAt: string;
  lastActiveAt: string;
  current: boolean;
}

const route = '/auth/sessions';
const notFound = (error: unknown) => error instanceof ApiError && error.status === 404;
const transport = { base: REMOTE_API_BASE, auth: false };
const formats: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' };

export function SessionDevices({ remote = false }: { remote?: boolean }) {
  const { t, i18n } = useTranslation();
  const format = new Intl.DateTimeFormat(i18n.resolvedLanguage, formats);
  const platforms = {
    web: t('account.sessions.web'),
    desktop: t('account.sessions.desktop'),
    mobile: t('account.sessions.mobile'),
  };
  const platform = (session: SessionDevice) => platforms[session.platform];
  const name = (session: SessionDevice) => session.device || platform(session);
  const queryClient = useQueryClient();
  // The dialog's next mount must not display a prior connection's snapshot.
  const instance = useId();
  const queryKey = ['session-devices', remote, instance];
  const options = remote ? transport : undefined;
  const [selected, select] = useState<SessionDevice>();
  const pending = useRef(false);
  const [notice, setNotice] = useState<'revoked' | 'gone'>();
  const devices = useQuery({
    queryKey,
    gcTime: 0,
    retry: false,
    networkMode: 'always',
    queryFn: async ({ signal }) => {
      const result = await api.get<{ sessions: SessionDevice[] }>(route, { ...options, signal, cache: 'no-store' });
      if (!Array.isArray(result?.sessions)) throw new Error('Invalid session list');
      return result.sessions;
    },
    select: (list) => [...list].sort((a, b) => Number(b.current) - Number(a.current) ||
      Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt)),
  });
  const revoke = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: (id: string) => api.delete<void>(route + '/' + encodeURIComponent(id), options),
    onSuccess: () => {
      select(undefined);
      setNotice('revoked');
      return queryClient.invalidateQueries({ queryKey, exact: true });
    },
    onError: (error) => {
      if (notFound(error)) {
        select(undefined);
        setNotice('gone');
        return queryClient.invalidateQueries({ queryKey, exact: true });
      }
    },
    onSettled: () => { pending.current = false; },
  });

  const close = () => {
    if (pending.current) return;
    select(undefined);
    revoke.reset();
  };
  const active = selected && devices.data?.some((session) => session.id === selected.id && !session.current);
  const confirm = () => {
    if (!selected || !active || devices.isError || devices.isFetching || pending.current) return;
    pending.current = true;
    revoke.mutate(selected.id);
  };
  const stable = !devices.isFetching && !devices.isError && !revoke.isPending;
  const date = (value: string) => {
    const at = Date.parse(value);
    return Number.isFinite(at) ? <time dateTime={value}>{format.format(at)}</time> : '—';
  };
  return (
    <Panel title={t('account.sessions.title')} actions={
      <Button variant="outline" size="sm" loading={devices.isFetching} disabled={revoke.isPending}
        onClick={() => { setNotice(undefined); void devices.refetch(); }}>
        {t('account.sessions.refresh')}
      </Button>
    }>
      {notice ? <p role="status" className="mb-2 text-sm">{notice === 'revoked' ? t('account.sessions.revoked') : t('account.sessions.gone')}</p> : null}
      {devices.isPending ? <p role="status" className="text-sm text-muted-foreground">{t('account.sessions.loading')}</p>
        : devices.isError ? <p role="alert" className="text-sm text-muted-foreground">
          {t(notFound(devices.error) ? 'account.sessions.unsupported' : 'account.sessions.loadFailed')}
        </p>
        : !devices.data?.length ? <p className="text-sm text-muted-foreground">{t('account.sessions.empty')}</p>
        : <ul className="divide-y divide-border/70">
          {devices.data.map((session) => (
            <li key={session.id} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="break-words text-sm font-medium">{name(session)}</span>
                  {session.device ? <Badge>{platform(session)}</Badge> : null}
                  {session.current ? <Badge tone="primary">{t('account.sessions.current')}</Badge> : null}
                </div>
                <dl className="mt-1 text-xs text-muted-foreground">
                  <div><dt className="inline">{t('account.sessions.started')}</dt>{' '}<dd className="inline">{date(session.createdAt)}</dd></div>
                  <div><dt className="inline">{t('account.sessions.lastActive')}</dt>{' '}<dd className="inline">{date(session.lastActiveAt)}</dd></div>
                </dl>
              </div>
              {!session.current ? (
                <Button variant="outline" size="sm" disabled={!stable} onClick={() => {
                  setNotice(undefined);
                  revoke.reset();
                  select(session);
                }} aria-label={t('account.sessions.revokeDevice', { device: name(session) })}>
                  {t('account.sessions.revoke')}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>}
      <Modal open={Boolean(selected)} title={t('account.sessions.confirmTitle')} onClose={close}
        dismissible={!revoke.isPending}
        description={t('account.sessions.confirmBody', { device: selected ? name(selected) : '' })}
        footer={
          <>
            <Button variant="outline" onClick={close} disabled={revoke.isPending}>{t('common.cancel')}</Button>
            <Button variant="destructive" loading={revoke.isPending} disabled={!active || !stable}
              onClick={confirm}>{t('account.sessions.revoke')}</Button>
          </>
        }>
        {revoke.isError && !notFound(revoke.error) ? <p role="alert" className="text-sm text-destructive">
          {t('account.sessions.revokeFailed')}
        </p> : null}
        {!active && selected && !revoke.isPending ? <p role="alert" className="text-sm">{t('account.sessions.gone')}</p> : null}
      </Modal>
    </Panel>
  );
}
