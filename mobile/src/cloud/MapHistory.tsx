import { useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useAssistantCloud } from '../Cloud';
import { decodeMap } from '../documents';
import { sceneFor } from '../geometry';
import type { Session } from '../library';
import { MapCanvas } from '../MapCanvas';
import { BrandButton, Button, Panel, useResponsive, useUI } from '../ui';
import { CloudError, object } from './client';
import { canRestoreHistory, currentHistoryScope } from './historyGuard';

type Entry = { version: number; title: string; createdAt: string; sizeBytes: number };
type Page = { items: Entry[]; currentVersion: number; hasMore?: boolean; total?: number };
type Preview = { document: ReturnType<typeof decodeMap>['document']; index: number };
const size = 10;
const integer = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x > 0;
function entry(x: unknown): x is Entry {
  return object(x) && integer(x.version) && typeof x.title === 'string' && typeof x.createdAt === 'string'
    && typeof x.sizeBytes === 'number' && Number.isSafeInteger(x.sizeBytes) && x.sizeBytes >= 0;
}
const copy = {
  zh: { title:'云端版本', unavailable:'需要联网、登录并绑定云端导图。', failed:'无法读取云端版本。请检查网络或升级服务器。', empty:'暂无历史版本。',
    view:'只读预览', restore:'恢复云端版本', cancel:'取消', ask:'仅恢复云端副本，不改动本机导图。恢复后请回文件库同步。',
    done:'云端已恢复。请回文件库同步；本机导图未改动。', conflict:'版本或本机草稿已变化。请先保存或同步，再重新打开历史。',
    retry:'重试', busy:'处理中…', next:'下一页', prev:'上一页', back:'版本列表', unknown:'云端', failedRestore:'无法确认恢复结果。请检查云端版本后再试。' },
  en: { title:'Cloud versions', unavailable:'Connect and sign in, then bind this map to a cloud copy.', failed:'Could not read cloud versions. Check the connection or update the server.', empty:'No historical versions.',
    view:'Read-only preview', restore:'Restore cloud version', cancel:'Cancel', ask:'This restores the cloud copy only. Your local map is unchanged. Sync it from the library afterward.',
    done:'Cloud copy restored. Sync from the library; your local map is unchanged.', conflict:'The cloud version or local draft changed. Save or sync, then reopen version history.',
    retry:'Retry', busy:'Working…', next:'Next page', prev:'Previous page', back:'Version list', unknown:'Cloud', failedRestore:'Could not confirm restoration. Check cloud history before trying again.' },
} as const;

export function MapHistory({ session, close }: { session: Session; close: () => void }) {
  const scope = useAssistantCloud(session.key);
  const { lang, s } = useUI();
  const { height } = useResponsive();
  const t = copy[lang];
  const [page, setPage] = useState<Page>();
  const [number, setNumber] = useState(1);
  const [preview, setPreview] = useState<Preview>();
  const [confirm, setConfirm] = useState<Entry>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const initial = useRef({ scope, state: session.store.getState() }).current;
  const latest = useRef(scope); latest.current = scope;
  const current = () => currentHistoryScope(initial.scope, latest.current);
  const visible = !!current();
  function run(work: (signal: AbortSignal) => Promise<void>, restoring = false) {
    if (request.current || !current()) return;
    const ctl = new AbortController();
    request.current = ctl; setBusy(true); setNotice('');
    void work(ctl.signal).catch(error => {
      if (!ctl.signal.aborted && current()) setNotice(error instanceof CloudError && error.status === 409
        ? t.conflict : restoring ? t.failedRestore : t.failed);
    }).finally(() => { if (request.current === ctl) { request.current = null; setBusy(false); } });
  }
  function get(next: number) {
    run(async signal => {
      const a = current()!;
      const result = await a.client.request('/api/v1/maps/' + encodeURIComponent(a.mapUid) + '/revisions?page=' + next + '&page_size=' + size, 'GET', undefined, false, signal);
      if (!object(result) || !Array.isArray(result.items) || result.items.length > size || !result.items.every(entry) || !integer(result.currentVersion)) throw Error();
      if (current() && !signal.aborted) { setPage(result as Page); setNumber(next); }
    });
  }
  useEffect(() => {
    if (visible) get(1);
    return () => { request.current?.abort(); request.current = null; };
  }, [visible]);
  function inspect(item: Entry) {
    run(async signal => {
      const a = current()!;
      const value = await a.client.request('/api/v1/maps/' + encodeURIComponent(a.mapUid) + '/revisions/' + item.version, 'GET', undefined, false, signal);
      if (!object(value) || value.version !== item.version || !object(value.document)) throw Error();
      const decoded = decodeMap(JSON.stringify(value.document));
      if (decoded.warnings.length || !decoded.document.sheets.length) throw Error();
      if (!signal.aborted && current()) setPreview({ document: decoded.document, index: 0 });
    });
  }
  function restore() {
    if (!page || !confirm) return;
    const a = current();
    const state = session.store.getState();
    if (!a || !canRestoreHistory(initial.state, state, a.mapVersion, page.currentVersion)) {
      setConfirm(undefined); setNotice(t.conflict); return;
    }
    run(async signal => {
      const result = await a.client.request('/api/v1/maps/' + encodeURIComponent(a.mapUid) + '/revisions/' + confirm.version + '/restore',
        'POST', { expectedVersion: page.currentVersion }, false, signal);
      if (!object(result) || !integer(result.version) || result.version <= page.currentVersion) throw Error();
      if (current() && !signal.aborted) { setConfirm(undefined); setPreview(undefined); setPage(undefined); setNotice(t.done); }
    }, true);
  }
  const sheet = preview?.document.sheets[preview.index];
  const theme = preview?.document.theme;
  const scene = useMemo(() => sheet && theme ? sceneFor(sheet, theme) : undefined, [sheet, theme]);
  return <Panel close={close} title={t.title} canClose={() => !busy}>
    {!visible ? <Text style={s.body}>{t.unavailable}</Text> : <>
      {busy && <Text accessibilityLiveRegion="polite" style={s.body}>{t.busy}</Text>}
      {!!notice && <Text accessibilityRole="alert" style={s.body}>{notice}</Text>}
      {!page && !busy && notice !== t.done && <BrandButton label={t.retry} action={() => get(1)} />}
      {preview && sheet && scene ? <>
        <Button icon="chevron-left" label={t.back} action={() => setPreview(undefined)} />
        <Text style={s.body}>{t.view} · {sheet.title}</Text>
        <View style={[s.row, { gap: 8 }]}>
          <Button icon="chevron-left" label={t.prev} disabled={preview.index === 0} action={() => setPreview({ ...preview, index: preview.index - 1 })} />
          <Text style={s.small}>{preview.index + 1}/{preview.document.sheets.length}</Text>
          <Button icon="chevron-right" label={t.next} disabled={preview.index + 1 >= preview.document.sheets.length} action={() => setPreview({ ...preview, index: preview.index + 1 })} />
        </View>
        <View style={{height: Math.min(420, height * 0.48), overflow: 'hidden' }} pointerEvents="none">
          <MapCanvas key={sheet.id} sheet={sheet} scene={scene} selected={[]} reading fitKey={0} focusKey={0} onSelect={() => {}} movable={false} onMove={() => {}} />
        </View>
      </> : confirm ? <>
        <Text style={s.body}>{confirm.title} · v{confirm.version}</Text>
        <Text style={s.body}>{t.ask}</Text>
        <BrandButton testID="history-confirm" label={t.restore} disabled={busy} action={restore} />
        <BrandButton label={t.cancel} disabled={busy} action={() => setConfirm(undefined)} />
      </> : page && <>
        {!page.items.length && <Text style={s.body}>{t.empty}</Text>}
        {page.items.map(item => <View key={item.version} style={[s.card, { gap: 5 }]}>
          <Text style={s.body}>{item.title} · v{item.version}</Text>
          <Text style={s.small}>{Number.isFinite(Date.parse(item.createdAt)) ? new Date(item.createdAt).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US') : '—'} · {t.unknown}</Text>
          <View style={[s.row, { gap: 6, flexWrap: 'wrap' }]}>
            <Button icon="eye" label={t.view} disabled={busy} action={() => inspect(item)} />
            <Button icon="rotate-ccw" label={t.restore} disabled={busy} action={() => { setNotice(''); setConfirm(item); }} />
          </View>
        </View>)}
        <View style={s.row}>
          <Button icon="chevron-left" label={t.prev} disabled={busy || number <= 1} action={() => get(number - 1)} />
          <Text style={s.small}>{number}</Text>
          <Button icon="chevron-right" label={t.next} disabled={busy || !(page.hasMore ?? (page.total == null ? page.items.length === size : number * size < page.total))} action={() => get(number + 1)} />
        </View>
      </>}
    </>}
  </Panel>;
}
