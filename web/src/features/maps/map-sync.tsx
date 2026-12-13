/** 桌面同步与编辑器的本机自动保存是两层状态。只按已落盘的导图操作。 */
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { LoadingState } from '@/components/ui/loading-state';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { mapApi } from '@/lib/api/maps';
import { formatDateTime } from '@/lib/format';
import {
  fetchMapConflict, fetchMapSources, isDesktop, resolveMapConflict, sourceLabelKey, uploadMapToCloud,
  type ConflictSide, type SourceLabel,
} from '@/lib/desktop';
import { isDraftNewer, readDraft } from '@/features/editor/persistence/local-draft';
import { mapKeys } from './queries';
import { SourceBadge } from './source-badge';

const sourceKey = ['desktop', 'map-sources'] as const;

function refresh(client: QueryClient) {
  return Promise.all([
    client.invalidateQueries({ queryKey: sourceKey }),
    client.invalidateQueries({ queryKey: ['desktop', 'status'] }),
    client.invalidateQueries({ queryKey: mapKeys.lists() }),
  ]);
}

type EditorCheck = (version: number) => boolean;

export function useMapSync(canReplace?: EditorCheck) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [conflictUid, setConflictUid] = useState<string | null>(null);
  const sources = useQuery({
    queryKey: sourceKey,
    queryFn: fetchMapSources,
    enabled: isDesktop(),
    networkMode: 'always', // 浏览器离线时本机回环服务仍然可用。
    refetchOnMount: 'always',
    refetchInterval: 10_000,
  });
  const upload = useMutation({
    networkMode: 'always',
    mutationFn: async ({ uid }: { uid: string; kind: SourceLabel }) => {
      const result = await uploadMapToCloud(uid);
      if (result?.mapUid !== uid || !result.remoteUid || !['synced', 'conflict', 'local-dirty'].includes(result.state)) {
        throw new Error(t('desktop.sync.unconfirmed'));
      }
      return result;
    },
    onSuccess: (result, { uid, kind }) => {
      if (result.state === 'conflict') setConflictUid(uid);
      else if (result.state === 'local-dirty') toast.warning(t('desktop.sync.newerEdits'));
      else toast.success(t(kind === 'local' ? 'desktop.upload.success' : 'desktop.sync.saved'));
    },
    onError: (error) => toast.error(error.message || t('desktop.sync.error')),
    onSettled: () => refresh(client),
  });
  const busy = upload.isPending || conflictUid !== null;
  const start = (uid: string, kind: SourceLabel) => {
    if (busy) return;
    if (kind === 'conflict') setConflictUid(uid);
    else upload.mutate({ uid, kind });
  };
  const badge = (uid: string, updatedAt?: string, disabled = false) => {
    if (!isDesktop() || !sources.data) return null;
    const kind = sourceLabelKey(sources.data.get(uid), updatedAt);
    const action = kind === 'dirty' || kind === 'offline' || kind === 'conflict' || (kind === 'local' && !!canReplace);
    return (
      <SourceBadge kind={kind} disabled={disabled || busy} pending={upload.isPending && upload.variables.uid === uid}
        onAction={action ? () => start(uid, kind) : undefined} />
    );
  };
  const dialog = conflictUid ? createPortal(
    <MapConflictDialog key={conflictUid} uid={conflictUid} canReplace={canReplace} onClose={() => setConflictUid(null)} />,
    document.body,
  ) : null;
  const retry = sources.isError && !sources.data
    ? <Button variant="link" size="sm" onClick={() => void sources.refetch()}>{t('desktop.sync.retryStatus')}</Button>
    : null;
  return { sources, start, busy, badge, dialog, retry };
}

export function EditorMapSync({ uid, updatedAt, saved, canReplace }: {
  uid: string; updatedAt?: string; saved: boolean; canReplace: EditorCheck;
}) {
  const sync = useMapSync(canReplace);
  return <>{saved && (sync.retry ?? sync.badge(uid, updatedAt))}{sync.dialog}</>;
}

type Choice = 'copy' | 'keepLocal' | 'keepRemote';

function Side({ name, side }: { name: string; side: ConflictSide }) {
  const { t } = useTranslation();
  return (
    <div className="min-w-0 rounded-lg bg-muted/60 p-3">
      <dt className="text-xs text-muted-foreground">{name} · v{side.version}</dt>
      <dd className="my-1 break-words text-sm font-medium">{side.title}</dd>
      <dd className="text-xs text-muted-foreground">{t('maps.nodeCount', { count: side.nodeCount })} · {formatDateTime(side.updatedAt)}</dd>
    </div>
  );
}

function MapConflictDialog({ uid, canReplace, onClose }: { uid: string; canReplace?: EditorCheck; onClose: () => void }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [choice, setChoice] = useState<Choice | null>(null);
  const [copy, setCopy] = useState<{ token: string; title: string } | null>(null);
  const preview = useQuery({
    // 确认一定针对用户看到的版本：禁止重连、聚焦或全局状态刷新时暗换预览。
    queryKey: ['map-conflict', uid],
    queryFn: async () => {
      const next = await fetchMapConflict(uid);
      if (!next?.token || !next.local?.version || !next.remote?.version) throw new Error(t('desktop.sync.unconfirmed'));
      return next;
    },
    retry: false, gcTime: 0, staleTime: Infinity, networkMode: 'always', refetchOnReconnect: false, refetchOnWindowFocus: false,
  });
  const pair = preview.isFetching ? undefined : preview.data;
  const resolve = useMutation({
    networkMode: 'always',
    mutationFn: async (selection: Choice) => {
      if (!pair || (canReplace && !canReplace(pair.local.version))) throw new Error(t('desktop.conflict.reopen'));
      const draft = readDraft(uid);
      if (draft && isDraftNewer(draft, pair.local.updatedAt)) throw new Error(t('desktop.conflict.draft'));
      // 本机复制和云端同步不是一个事务。先验证复制结果，第二步失败时不丢副本。
      if (selection === 'copy' && copy?.token !== pair.token) {
        const saved = await mapApi.duplicate(uid);
        if (!saved?.uid || saved.uid === uid) throw new Error(t('desktop.conflict.copyFailed'));
        setCopy({ token: pair.token, title: saved.title });
        void client.invalidateQueries({ queryKey: mapKeys.lists() });
      }
      const result = await resolveMapConflict(uid, selection === 'keepLocal', pair.token);
      if (!result?.resolved || result.mapUid !== uid) throw new Error(t('desktop.sync.unconfirmed'));
      if (selection !== 'keepLocal' && canReplace?.(pair.local.version)) {
        // 只有主动采用云端时才重载，其他状态刷新不得清掉正在编辑的内容或撤销历史。
        void client.invalidateQueries({ queryKey: ['map', uid], exact: true });
      }
    },
    onSuccess: (_, selection) => {
      toast.success(t(selection === 'copy' ? 'desktop.conflict.copied' : 'desktop.conflict.resolved'));
      onClose();
    },
    onSettled: () => refresh(client),
  });
  const busy = resolve.isPending;
  const error = preview.error ?? resolve.error;
  const reload = () => {
    setChoice(null);
    resolve.reset();
    void preview.refetch();
    void refresh(client);
  };
  return (
    <Modal open title={t('desktop.conflict.title')} onClose={onClose} dismissible={!busy}
      footer={<>
        <Button variant="outline" disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
        {pair && <Button variant={choice && choice !== 'copy' ? 'destructive' : 'default'}
          disabled={!choice} loading={busy} onClick={() => { if (choice) resolve.mutate(choice); }}>
          {t(choice === 'keepLocal' ? 'desktop.conflict.confirmLocal'
            : choice === 'keepRemote' ? 'desktop.conflict.confirmRemote'
            : choice === 'copy' ? 'desktop.conflict.confirmCopy' : 'desktop.actions.resolve')}
        </Button>}
      </>}>
      <div className="space-y-3 text-sm">
        {preview.isFetching && <LoadingState />}
        {pair && <>
          <dl className="grid grid-cols-2 gap-2">
            <Side name={t('desktop.source.local')} side={pair.local} />
            <Side name={t('desktop.conflict.cloud')} side={pair.remote} />
          </dl>
          <fieldset disabled={busy} className="space-y-2">
            <legend className="mb-2 text-xs text-muted-foreground">{t('desktop.conflict.body')}</legend>
            {(['copy', 'keepLocal', 'keepRemote'] as const).map((value) => (
              <label key={value} className="flex cursor-pointer items-start gap-2 rounded-lg border border-border p-3 has-checked:border-primary has-checked:bg-primary/5">
                <input type="radio" name="sync-choice" className="mt-1 accent-primary" checked={choice === value} onChange={() => setChoice(value)} />
                <span>{t(`desktop.conflict.${value}`)}</span>
              </label>
            ))}
          </fieldset>
        </>}
        {copy && !busy && <p className="break-words text-muted-foreground">{t('desktop.conflict.copyKept', { title: copy.title })}</p>}
        {error && <div role="alert" className="flex items-center justify-between gap-2 text-destructive">
          <span className="break-words">{error.message || t('desktop.sync.error')}</span>
          <Button variant="outline" className="shrink-0 text-foreground" size="sm" onClick={reload}>
            {t(preview.error ? 'common.retry' : 'common.refresh')}
          </Button>
        </div>}
      </div>
    </Modal>
  );
}
