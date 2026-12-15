import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { SelectField, TextField } from '@/components/ui/input';
import { LoadingState } from '@/components/ui/loading-state';
import { Panel } from '@/components/ui/panel';
import { api } from '@/lib/api/client';
import { formatDateTime } from '@/lib/format';

type Session = { uid: string; ownerId: number; kind: 'create' | 'edit'; title: string; mapUid?: string; sheetId?: string; updatedAt: number };
type Message = { requestId: string; sequence: number; prompt: string; status: string; result: unknown; model?: string; createdAt: number };
type Detail = { session: Session; messages: Message[] };
const pageSize = 20;
const endpoint = '/admin/ai/sessions';
const date = (seconds: number) => formatDateTime(new Date(seconds * 1_000).toISOString());

export function AIHistoryPanel() {
  const { t } = useTranslation();
  const tr = (k: string) => { const key = 'admin.aiHistory.' + k; return t(key); };
  const [search, setSearch] = useState('');
  const [draftKind, setDraftKind] = useState('');
  const [filter, setFilter] = useState({ page: 1, q: '', kind: '' });
  const [uid, setUID] = useState('');
  const [before, setBefore] = useState<number[]>([]);
  const list = useQuery({
    queryKey: ['admin', 'ai-history', 'list', filter],
    queryFn: ({ signal }) => api.get<Session[]>(endpoint + '?' + new URLSearchParams({ ...filter, page: String(filter.page), pageSize: String(pageSize) }), { signal }),
    gcTime: 0, retry: false, refetchOnWindowFocus: false,
  });
  const details = useQuery({
    queryKey: ['admin', 'ai-history', 'detail', uid, before.at(-1)],
    queryFn: ({ signal }) => api.get<Detail>(endpoint + '/' + encodeURIComponent(uid) + '?pageSize=' + pageSize +
      (before.length ? '&before=' + before.at(-1) : ''), { signal }),
    enabled: !!uid, gcTime: 0, retry: false, refetchOnWindowFocus: false,
  });
  const apply = (event: FormEvent) => {
    event.preventDefault(); setUID(''); setBefore([]);
    setFilter({ page: 1, q: search.trim(), kind: draftKind });
  };
  const go = (page: number) => { setUID(''); setBefore([]); setFilter({ ...filter, page }); };
  const rows = list.data ?? [];
  const messages = details.data?.messages ?? [];
  return <Panel title={tr('title')}>
    <p className="mb-4 text-sm text-muted-foreground">{tr('audited')}</p>
    <form onSubmit={apply} className="mb-4 flex flex-wrap items-end gap-2">
      <TextField label={tr('search')} value={search} onChange={(event) => setSearch(event.target.value)} maxLength={100} />
      <SelectField label={tr('kind')} value={draftKind} onChange={setDraftKind}
        options={['', 'create', 'edit'].map(value => ({ value, label: tr(value || 'all') }))} />
      <Button type="submit" variant="outline">{tr('apply')}</Button>
    </form>
    {list.isPending ? <LoadingState /> : list.isError ? <p role="alert" className="text-sm text-destructive">
      {tr('failed')} <Button variant="outline" size="sm" onClick={() => void list.refetch()}>{t('common.retry')}</Button>
    </p> : <>
      {rows.length === 0 && <p className="text-sm text-muted-foreground">{tr('empty')}</p>}
      <ul className="divide-y divide-border">
        {rows.map(row => <li key={row.uid} className="flex flex-wrap items-center justify-between gap-2 py-3">
          <div className="min-w-0">
            <p className="break-words text-sm font-medium">{row.title}</p>
            <p className="break-words text-xs text-muted-foreground">
              {tr(row.kind)} · {tr('owner')} #{row.ownerId} · {date(row.updatedAt)}
              {row.mapUid ? ' · ' + tr('map') + ' ' + row.mapUid : ''}
            </p>
          </div>
          <Button variant="outline" size="sm" aria-expanded={uid === row.uid} onClick={() => {
            setUID(uid === row.uid ? '' : row.uid); setBefore([]);
          }}>{uid === row.uid ? tr('hide') : tr('open')}</Button>
        </li>)}
      </ul>
      {(rows.length >= pageSize || filter.page > 1) && <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={filter.page <= 1} onClick={() => go(filter.page - 1)}>{t('admin.audit.prev')}</Button>
        <Button variant="outline" size="sm" disabled={rows.length < pageSize} onClick={() => go(filter.page + 1)}>{t('admin.audit.next')}</Button>
      </div>}
    </>}
    {uid && <section aria-label={tr('messages')} className="mt-4 border-t border-border pt-4">
      <h3 className="mb-3 break-words font-medium">{details.data?.session.title || tr('messages')}</h3>
      {details.isPending ? <LoadingState /> : details.isError ? <p role="alert" className="text-sm text-destructive">
        {tr('failed')} <Button variant="outline" size="sm" onClick={() => void details.refetch()}>{t('common.retry')}</Button>
      </p> : <>
        {messages.length === 0 && <p className="text-sm text-muted-foreground">{tr('empty')}</p>}
        <ol className="space-y-3">
          {messages.map(message => <li key={message.requestId} className="rounded-lg border border-border p-3">
            <p className="mb-2 text-xs text-muted-foreground">
              #{message.sequence} · {tr('state.' + message.status)} · {date(message.createdAt)}{message.model ? ' · ' + message.model : ''}
            </p>
            <p className="whitespace-pre-wrap break-words text-sm">{message.prompt}</p>
            {message.result !== null && message.result !== undefined && <details className="mt-2 text-sm">
              <summary className="cursor-pointer">{tr('result')}</summary>
              <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded bg-muted p-2 text-xs">{JSON.stringify(message.result, null, 2)}</pre>
            </details>}
          </li>)}
        </ol>
        {(before.length > 0 || messages.length >= pageSize) && <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={!before.length} onClick={() => setBefore(before.slice(0, -1))}>{t('admin.audit.prev')}</Button>
          <Button variant="outline" size="sm" disabled={messages.length < pageSize}
            onClick={() => { const last = messages.at(-1); if (last && last.sequence > 1) setBefore([...before, last.sequence]); }}>{t('admin.audit.next')}</Button>
        </div>}
      </>}
    </section>}
  </Panel>;
}
