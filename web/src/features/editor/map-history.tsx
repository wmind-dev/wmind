import { LoadingState } from '@/components/ui/loading-state';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { useEditorStoreApi } from '@/editor/store/use-editor';
import type { WmindDocument } from '@/editor/model/types';
import { apiRequest, getAccessToken } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { fetchDesktopStatus, fetchMapSources, isDesktop, REMOTE_API_BASE } from '@/lib/desktop';
import { XmindReadonlyDialog } from '@/features/open-file/xmind-readonly-dialog';

export type Revision = { version: number; title: string; createdAt: string; sizeBytes: number; source?: string };
type RevisionPage = { items: Revision[]; retention: number; currentVersion: number; total?: number; hasMore?: boolean };
type Snapshot = Revision & { document: WmindDocument };
const size = 10;

/** Preview-only: never follow a historical third-party URL or route cloud assets to a local owner. */
export function previewImageSource(source: string, desktop: boolean) {
  if (/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(source)) return source;
  if (!desktop && /^\/uploads\/[a-z0-9_-]+\.(?:png|jpe?g|webp|gif)$/i.test(source)) return source;
  return null;
}
function previewDocument(source: WmindDocument, desktop: boolean) {
  const doc = structuredClone(source);
  for (const sheet of doc.sheets) {
    const remaining = [sheet.rootTopic];
    while (remaining.length) {
      const topic = remaining.pop()!;
      topic.href = '';
      if (topic.image && !previewImageSource(topic.image.src, desktop)) topic.image = null;
      if (topic.content) {
        delete topic.content.localLink;
        delete topic.content.attachments;
        if (topic.content.equation && !previewImageSource(topic.content.equation.src, desktop)) delete topic.content.equation;
      }
      remaining.push(...topic.children.attached, ...topic.children.detached);
    }
  }
  return doc;
}

class HistoryUnavailable extends Error {}
async function target(uid: string, cloudCopy: boolean) {
  if (!cloudCopy) {
    const account = getAccessToken();
    if (!account) throw new HistoryUnavailable();
    return { uid, account, options: {}, writable: true };
  }
  const { cloud } = await fetchDesktopStatus();
  const map = (await fetchMapSources()).get(uid);
  if (!cloud.connected || !cloud.aiScope || !map?.remoteUid || map.deleted) throw new HistoryUnavailable();
  return { uid: map.remoteUid, account: cloud.aiScope, options: {
    base: REMOTE_API_BASE, headers: { 'X-Wmind-AI-Scope': cloud.aiScope },
  }, writable: map.state === 'synced' };
}

export function canRestoreRevision(state: { version: number; revision: number; save: { status: string } },
  version: number, revision: number) {
  return state.save.status === 'saved' && state.version === version && state.revision === revision;
}

type Props = { uid: string; close: () => void; reload: (guard: () => boolean) => Promise<boolean>; draftPending: boolean };
export function MapHistory(props: Props) {
  const [cloudCopy, setCloudCopy] = useState(false);
  const [hasCloud, setHasCloud] = useState(false);
  useEffect(() => {
    if (!isDesktop()) return;
    let live = true;
    void target(props.uid, true).then(() => { if (live) setHasCloud(true); }, () => {});
    return () => { live = false; };
  }, [props.uid]);
  return <HistoryBody key={cloudCopy ? 'cloud' : 'local'} {...props} cloudCopy={cloudCopy}
    switchCopy={hasCloud ? () => setCloudCopy(copy => !copy) : undefined} />;
}

function HistoryBody({ uid, close, reload, draftPending, cloudCopy, switchCopy }: Props & {
  cloudCopy: boolean; switchCopy?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const texts = (key: string) => { const full = 'mapHistory.' + key; return t(full); };
  const store = useEditorStoreApi();
  const cache = useQueryClient();
  const [items, setItems] = useState<RevisionPage>();
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [preview, setPreview] = useState<Snapshot>();
  const [confirm, setConfirm] = useState<{ item: Revision; version: number; revision: number; localVersion: number }>();
  const loaded = useRef<{ account: string; uid: string } | null>(null);
  const active = useRef<AbortController | null>(null);
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller; setBusy(true); setNotice('');
    try { await task(controller.signal); }
    catch (error) {
      if (controller.signal.aborted) return;
      setNotice(error instanceof ApiError && error.status === 409 ? 'conflict'
        : error instanceof HistoryUnavailable || error instanceof ApiError && error.status === 404 ? 'unavailable' : 'failed');
    } finally {
      if (active.current === controller) { active.current = null; if (!controller.signal.aborted) setBusy(false); }
    }
  }
  const base = (id: string) => '/maps/' + encodeURIComponent(id) + '/revisions';
  function load(next: number) {
    return run(async signal => {
      const current = await target(uid, cloudCopy);
      const result = await apiRequest<RevisionPage>(base(current.uid) + '?page=' + next + '&page_size=' + size,
        { ...current.options, signal });
      if (signal.aborted) return;
      if (!Array.isArray(result.items) || !Number.isSafeInteger(result.currentVersion)) throw new HistoryUnavailable();
      const after = await target(uid, cloudCopy);
      if (signal.aborted) return;
      if (after.account !== current.account || after.uid !== current.uid) throw new HistoryUnavailable();
      loaded.current = current; setItems(result); setPage(next);
    });
  }
  useEffect(() => {
    void load(1);
    return () => { active.current?.abort(); active.current = null; };
    // One instance per editor map; do not repeat on the pagination state.
  }, [uid]);
  function view(item: Revision) {
    void run(async signal => {
      const a = await target(uid, cloudCopy);
      if (a.account !== loaded.current?.account || a.uid !== loaded.current?.uid) throw new HistoryUnavailable();
      const result = await apiRequest<Snapshot>(base(a.uid) + '/' + item.version, { ...a.options, signal });
      const after = await target(uid, cloudCopy);
      if (signal.aborted) return;
      if (result.version !== item.version || after.account !== a.account || after.uid !== a.uid || !Array.isArray(result.document?.sheets))
        throw new HistoryUnavailable();
      setPreview({ ...result, document: previewDocument(result.document, cloudCopy) });
    });
  }
  function requestRestore(item: Revision) {
    const state = store.getState();
    if (!items || draftPending || !canRestoreRevision(state, state.version, state.revision)) { setNotice('saveFirst'); return; }
    if (!cloudCopy && state.version !== items.currentVersion) { setNotice('conflict'); return; }
    setConfirm({ item, version: items.currentVersion, localVersion: state.version, revision: state.revision });
  }
  function restore() {
    if (!confirm) return;
    const { item, version, localVersion, revision } = confirm;
    const clean = () => !draftPending && canRestoreRevision(store.getState(), localVersion, revision);
    void run(async signal => {
      if (!clean()) { setNotice('saveFirst'); setConfirm(undefined); return; }
      const a = await target(uid, cloudCopy);
      if (a.account !== loaded.current?.account || a.uid !== loaded.current?.uid || !a.writable) throw new HistoryUnavailable();
      if (!clean() || signal.aborted) { setNotice('saveFirst'); return; }
      const restored = await apiRequest<{ version: number }>(base(a.uid) + '/' + item.version + '/restore', {
        ...a.options, signal, retryAuth: false, method: 'POST', body: { expectedVersion: version },
      });
      setConfirm(undefined);
      if (!Number.isSafeInteger(restored.version) || restored.version <= version) throw Error('Invalid restore response');
      void cache.invalidateQueries({ queryKey: ['maps'] });
      if (cloudCopy) {
        void cache.invalidateQueries({ queryKey: ['desktop','map-sources'] });
        setItems(undefined);
        setNotice('desktopDone'); return;
      }
      if (await reload(() => !signal.aborted && clean() && getAccessToken() === a.account)) close();
      else setNotice('restoredReload');
    });
  }
  const dismiss = () => { if (!busy) close(); };
  const more = items?.hasMore ?? (items?.total != null ? page * size < items.total : (items?.items.length ?? 0) === size);
  return <>
    <Modal open title={t('mapHistory.title')} description={cloudCopy ? t('mapHistory.desktop') : isDesktop() ? t('mapHistory.localHint') : undefined}
      onClose={dismiss} dismissible={!busy} size="lg">
      <div className="space-y-3 p-5">
        {switchCopy && <Button type="button" variant="outline" disabled={busy || !!confirm} onClick={switchCopy}>
          {t(cloudCopy ? 'mapHistory.showLocal' : 'mapHistory.showCloud')}
        </Button>}
        {notice && <p role="status">{texts(notice)}</p>}
        {busy && <LoadingState />}
        {items && !confirm && <>
          <p className="text-sm text-muted-foreground">{t(isDesktop() && !cloudCopy ? 'mapHistory.localCurrent' : 'mapHistory.current')} v{items.currentVersion}</p>
          {!items.items.length && <p>{t('mapHistory.empty')}</p>}
          <ul className="space-y-2">
            {items.items.map(entry => <li key={entry.version} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2">
              <div className="min-w-0 break-words"><p>{entry.title} · v{entry.version}</p>
                <p className="text-xs text-muted-foreground">{Number.isFinite(Date.parse(entry.createdAt)) ? date.format(new Date(entry.createdAt)) : '—'} · {t(isDesktop() && !cloudCopy ? 'mapHistory.local' : 'mapHistory.cloud')}</p>
              </div>
              <div className="flex gap-1">
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => view(entry)}>{t('mapHistory.preview')}</Button>
                <Button type="button" size="sm" variant="outline" disabled={busy || draftPending} onClick={() => requestRestore(entry)}>{t('mapHistory.restore')}</Button>
              </div>
            </li>)}
          </ul>
          <div className="flex items-center gap-3">
            <Button type="button" variant="outline" disabled={busy || page <= 1} onClick={() => void load(page - 1)}>{t('mapHistory.previous')}</Button>
            <span>{page}</span>
            <Button type="button" variant="outline" disabled={busy || !more} onClick={() => void load(page + 1)}>{t('mapHistory.next')}</Button>
          </div>
        </>}
        {confirm && <div className="space-y-2">
          <p>{t('mapHistory.confirm')} v{confirm.item.version} · {confirm.item.title}</p>
          <div className="flex gap-2">
            <Button type="button" disabled={busy} onClick={restore}>{t('mapHistory.apply')}</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirm(undefined)}>{t('common.cancel')}</Button>
          </div>
        </div>}
        {!busy && notice && !confirm && <Button variant="outline" onClick={() => void load(1)}>{t('common.retry')}</Button>}
      </div>
    </Modal>
    {preview && <XmindReadonlyDialog key={preview.version} open title={preview.title + ' · v' + preview.version}
      document={preview.document} description={t('mapHistory.readOnly')} onClose={() => setPreview(undefined)} />}
  </>;
}
