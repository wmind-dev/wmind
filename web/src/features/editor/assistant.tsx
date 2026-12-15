import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/ui/icon';
import { Textarea } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { captureAIEdit, prepareAIEdit } from '@/editor/commands/ai-edit';
import { useEditorStoreApi, useEditor } from '@/editor/store/use-editor';
import { apiRequest, getAccessToken, getSessionGeneration } from '@/lib/api/client';
import { fetchDesktopStatus, fetchMapSources, isDesktop, REMOTE_API_BASE } from '@/lib/desktop';

type Session = { uid: string; mapUid: string; sheetId: string; kind: string; version: number; title: string; updatedAt?: number };
type Reply = { requestId: string; sequence: number; status: string; reasoningSummary?: string; mapVersion?: number; prompt: string; result?: { reply?: string; operations?: unknown } };
type Detail = { session: Session; messages: Reply[]; canContinue: boolean };
const path = '/ai/sessions';
const uidPattern = /^[a-f0-9]{32}$/;

async function target(uid: string) {
  if (!isDesktop()) {
    if (!getAccessToken()) throw Error('auth');
    return { mapUid: uid, scope: String(getSessionGeneration()), options: {} };
  }
  const { cloud } = await fetchDesktopStatus();
  const map = (await fetchMapSources()).get(uid);
  if (!cloud.aiScope || !map?.remoteUid || map.deleted || !['synced','local-dirty'].includes(map.state)) throw Error('binding');
  return { mapUid: map.remoteUid, scope: cloud.aiScope, options: {
    base: REMOTE_API_BASE, headers: { 'X-Wmind-AI-Scope': cloud.aiScope }, auth: false, retryAuth: false, redirect: 'error' as const,
  } };
}

export function EditorAssistant({ uid, close }: { uid: string; close: () => void }) {
  const { t } = useTranslation();
  const tr = (key: string) => { const full = 'editorAssistant.' + key; return t(full); };
  const store = useEditorStoreApi();
  const selected = useEditor(s => s.selection.length);
  const [prompt, setPrompt] = useState('');
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outgoing, setOutgoing] = useState('');
  const [earlier, setEarlier] = useState<number>();
  const [editing, setEditing] = useState<string>();
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const retry = useRef<{ fingerprint: string; id: string } | null>(null);
  const skipTail = useRef(false);
  const [notice, setNotice] = useState('');
  const [turns, setTurns] = useState<Reply[]>([]);
  const [sessions, setSessions] = useState<Session[]>();
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const [pending, setPending] = useState<{ count: number; titles: string[]; apply: (signal: AbortSignal) => Promise<void>; cancel: (signal: AbortSignal) => Promise<void> }>();
  const live = useRef<AbortController | null>(null);
  const session = useRef<Session | null>(null);
  const scope = useRef('');
  useEffect(() => () => { live.current?.abort(); }, []);
  useEffect(() => {
    if (skipTail.current) { skipTail.current = false; return; }
    if (log.current && !sessions) log.current.scrollTop = log.current.scrollHeight;
  }, [outgoing, turns, sessions, pending, notice]);
  useEffect(() => {
    const box = input.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = Math.min(148, box.scrollHeight) + 'px';
  }, [prompt, sessions]);
  function focus() { requestAnimationFrame(() => input.current?.focus({ preventScroll: true })); }
  function stop() {
    live.current?.abort(); live.current = null;
    setBusy(false); setOutgoing('');
  }
  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (live.current) return;
    const active = new AbortController();
    live.current = active; setBusy(true); setNotice('');
    try { await task(active.signal); }
    catch { if (!active.signal.aborted) setNotice('failed'); }
    finally { if (live.current === active) { live.current = null; if (!active.signal.aborted) { setBusy(false); setOutgoing(''); } } }
  }
  function clear() {
    session.current = null; retry.current = null; setPrompt(''); setEditing(undefined); setEdit(false); setEarlier(undefined); setSessions(undefined); setTurns([]); setReadOnly(false); setNotice('');
  }
  function connected(value: Awaited<ReturnType<typeof target>>) {
    if (scope.current && scope.current !== value.scope) { clear(); scope.current = value.scope; throw Error('account changed'); }
    scope.current = value.scope;
  }
  function owns(value: Session, mapUid: string, sheetId: string) {
    return uidPattern.test(value.uid) && value.kind === 'edit' && value.mapUid === mapUid && value.sheetId === sheetId;
  }
  function list(next: number) {
    void run(async signal => {
      const a = await target(uid); connected(a);
      const result = await apiRequest<Session[]>(path + '?kind=edit&pageSize=20&page=' + next, { ...a.options, signal });
      if (signal.aborted || (await target(uid)).scope !== a.scope) return;
      const items = result.filter(item => owns(item, a.mapUid, store.getState().sheetId));
      setSessions(prev => next === 1 ? items : [...prev ?? [], ...items]);
      setPage(next); setMore(result.length === 20);
    });
  }
  function resume(item: Session, before?: number) {
    void run(async signal => {
      const a = await target(uid); connected(a);
      if (!owns(item, a.mapUid, store.getState().sheetId)) return;
      const result = await apiRequest<Detail>(path + '/' + item.uid + (before ? '?before=' + before : ''), { ...a.options, signal });
      if (signal.aborted || (await target(uid)).scope !== a.scope || !owns(result.session, a.mapUid, store.getState().sheetId)) return;
      if (item.uid !== result.session.uid || (before && result.session.version !== session.current?.version)) {
        setNotice('stale'); return;
      }
      const rows = [...result.messages].reverse();
      skipTail.current = !!before;
      if (!before) clear();
      setEarlier(rows.length === 30 && rows[0].sequence > 1 ? rows[0].sequence : undefined);
      session.current = result.session;
      setTurns(previous => before ? [...rows, ...previous] : rows);
      setSessions(undefined); setReadOnly(!result.canContinue);
    });
  }
  function send(replay?: string) {
    const text = (replay ?? prompt).trim();
    // History is immutable. A one-tap replay is always read-only, never an
    // instruction to execute an earlier mutation on the current map.
    const allowEdits = replay === undefined && edit;
    if (!text || pending || readOnly || live.current || [...text].length > 4000) return;
    setOutgoing(text);
    void run(async signal => {
      const a = await target(uid); connected(a);
      const initial = store.getState();
      const snapshot = captureAIEdit(initial.doc, initial.sheetId, initial.selection, initial.revision);
      const current = () => {
        const s = store.getState();
        return !signal.aborted && s.doc === snapshot.doc && s.revision === snapshot.revision && s.sheetId === snapshot.context.sheetId
          && s.selection.length === snapshot.context.selectedIds.length && s.selection.every((id,i) => id === snapshot.context.selectedIds[i]);
      };
      const options = { ...a.options, signal };
      const map = await apiRequest<{ version: number }>('/maps/' + encodeURIComponent(a.mapUid), options);
      if (!current() || !isDesktop() && map.version !== initial.version) { setNotice('stale'); return; }
      const saved = session.current ?? await apiRequest<Session>(path, { ...options, method: 'POST',
        body: { kind: 'edit', title: initial.doc.title, mapUid: a.mapUid, sheetId: snapshot.context.sheetId } });
      if (!current() || !owns(saved, a.mapUid, snapshot.context.sheetId)) { setNotice('stale'); return; }
      session.current = saved;
      const fingerprint = JSON.stringify([a.scope, saved.uid, text, allowEdits, saved.version, map.version, snapshot.context]);
      const requestId = retry.current?.fingerprint === fingerprint ? retry.current.id : Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('');
      retry.current = { fingerprint, id: requestId };
      const receipt = await apiRequest<Reply>(path + '/' + saved.uid + '/messages', { ...options, method: 'POST',
        body: { requestId, prompt: text, expectedVersion: saved.version, expectedMapVersion: map.version,
          allowEdits, context: snapshot.context } });
      if (signal.aborted) return;
      if (receipt.requestId !== requestId || receipt.prompt !== text || receipt.mapVersion !== map.version || receipt.sequence !== saved.version + 1) throw Error('receipt');
      const bound = async () => { const fresh = await target(uid); return fresh.scope === a.scope && fresh.mapUid === a.mapUid && current(); };
      const fresh = await target(uid);
      if (signal.aborted) return;
      if (fresh.scope !== a.scope || fresh.mapUid !== a.mapUid) { clear(); setNotice('stale'); return; }
      if (receipt.status === 'running') { setNotice('working'); return; }
      retry.current = null;
      session.current = { ...saved, version: receipt.sequence };
      setTurns(previous => [...previous, receipt]);
      if (replay === undefined && (receipt.status === 'ready' || receipt.status === 'pending_confirmation')) {
        setPrompt(''); setEditing(undefined);
      }
      if (!current()) { setNotice('stale'); return; }
      if (!['ready','pending_confirmation'].includes(receipt.status) || !receipt.result) { setNotice('failed'); return; }
      const ops = receipt.result.operations;
      if (!Array.isArray(ops)) throw Error('schema');
      if (!ops.length) return;
      if (!allowEdits || snapshot.context.truncated && ops.some(op => op?.op === 'delete' || op?.op === 'move')) throw Error('scope');
      const plan = prepareAIEdit(snapshot, { operations: ops });
      const mark = async (status: string, writeSignal: AbortSignal) => {
        await apiRequest(path + '/' + saved.uid + '/messages/' + requestId,
          { ...a.options, method: 'PATCH', body: { status }, signal: writeSignal });
        if (!writeSignal.aborted) setTurns(rows => rows.map(row => row.requestId === requestId ? { ...row, status } : row));
      };
      async function apply(confirmed: boolean, writeSignal: AbortSignal) {
        if (!await bound() || writeSignal.aborted || !current()) { setNotice('stale'); return; }
        const remote = await apiRequest<{ version:number }>('/maps/' + encodeURIComponent(a.mapUid), { ...options, signal: writeSignal });
        if (writeSignal.aborted || !await bound() || !current() || remote.version !== map.version) { setNotice('stale'); return; }
        const state = store.getState();
        state.dispatch(plan.command(state.revision, confirmed));
        setNotice('changed');
        try { await mark('applied', writeSignal); } catch { setNotice('markFailed'); }
      }
      if (plan.requiresConfirmation) setPending({ count: plan.deletedTopics,
        titles: ops.filter(op => op?.op === 'delete').map(op => snapshot.context.nodes.find(n => n.id === op.id)?.title || '…'),
        apply: fresh => apply(true, fresh), cancel: fresh => mark('cancelled', fresh) });
      else await apply(false, signal);
    });
  }
  const locked = busy || !!pending;
  const beginEdit = (row: Reply) => {
    setEditing(row.requestId); setPrompt(row.prompt); setEdit(false); setNotice(''); focus();
  };
  const dismiss = () => { stop(); close(); };
  return <aside id="editor-ai-sidebar" aria-label={tr('title')}
    className="absolute inset-y-0 right-0 z-30 flex w-full min-w-0 max-w-full flex-col border-l border-border bg-card shadow-sm sm:w-[22rem] lg:static lg:w-[clamp(22rem,29vw,28rem)] lg:shrink-0"
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
        if (sessions) setSessions(undefined);
        else if (editing) { setEditing(undefined); setPrompt(''); }
        else dismiss();
      }
    }}>
    <header className="flex shrink-0 items-center gap-1 border-b border-border/60 px-3 py-2">
      <Icon name="sparkles" className="size-5 text-primary" />
      <h2 className="min-w-0 flex-1 truncate pl-1 text-sm font-semibold">{tr('title')}</h2>
      <Button size="icon" variant="ghost" className="size-9" aria-label={tr('new')} title={tr('new')}
        disabled={locked} onClick={() => { clear(); focus(); }}><Icon name="plus" className="size-4" /></Button>
      <Button size="icon" variant={sessions ? 'secondary' : 'ghost'} className="size-9" aria-label={tr('history')}
        aria-expanded={!!sessions} title={tr('history')} disabled={locked}
        onClick={() => sessions ? setSessions(undefined) : list(1)}><Icon name="clock" className="size-4" /></Button>
      <Button size="icon" variant="ghost" className="size-9" aria-label={tr('close')} title={tr('close')}
        onClick={dismiss}><Icon name="x" className="size-4" /></Button>
    </header>
    <div ref={log} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 text-sm leading-relaxed">
      {sessions ? <div className="space-y-2">
        <Button size="sm" variant="ghost" onClick={() => setSessions(undefined)}>
          <Icon name="chevron-left" className="size-4" />{tr('history')}</Button>
        {!sessions.length && <p className="text-muted-foreground">{tr('empty')}</p>}
        {sessions.map(item => <Button key={item.uid} disabled={busy} variant="ghost"
          className="h-auto w-full justify-start gap-3 rounded-xl bg-muted/40 p-3 text-left" onClick={() => resume(item)}>
          <Icon name="clock" className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1">
            <span className="block truncate">{item.title}</span>
            {item.updatedAt && <span className="mt-1 block text-xs text-muted-foreground">{new Date(item.updatedAt * 1000).toLocaleString()}</span>}
          </span><Icon name="chevron-right" className="size-4" />
        </Button>)}
        {more && <Button size="sm" variant="outline" disabled={busy} onClick={() => list(page + 1)}>{tr('more')}</Button>}
      </div> : <>
        {earlier && <Button variant="ghost" size="sm" disabled={locked} onClick={() => {
          if (session.current) resume(session.current, earlier);
        }}>{tr('older')}</Button>}
        {!turns.length && !outgoing && <div className="flex h-full min-h-44 flex-col items-center justify-center gap-3 px-3 text-center">
          <span className="grid size-12 place-items-center rounded-2xl bg-primary/10 text-primary">
            <Icon name="sparkles" className="size-6" />
          </span>
          <h3 className="text-lg font-semibold">{tr('welcome')}</h3>
          <Button variant="outline" size="sm" className="rounded-full" disabled={locked || readOnly}
            onClick={() => { setPrompt(tr('suggest')); setEdit(false); focus(); }}>{tr('suggest')}</Button>
        </div>}
        <ol aria-live="polite" className="space-y-6">
          {turns.map(turn => <li key={turn.requestId} className="space-y-2 [overflow-wrap:anywhere]">
            <p className="ml-auto w-fit max-w-[88%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-muted px-3.5 py-2.5">
              <span className="sr-only">{tr('you')}: </span>{turn.prompt}
            </p>
            {!readOnly && <div className="flex justify-end gap-1 text-muted-foreground">
              <Button variant="ghost" size="sm" className="h-8 gap-1 px-2 text-xs" disabled={locked} onClick={() => beginEdit(turn)}>
                <Icon name="pencil" className="size-3.5" />{tr('editMessage')}
              </Button>
              <Button variant="ghost" size="sm" className="h-8 gap-1 px-2 text-xs" disabled={locked} onClick={() => send(turn.prompt)}>
                <Icon name="redo" className="size-3.5" />{tr('resend')}
              </Button>
            </div>}
            {typeof turn.reasoningSummary === 'string' && !!turn.reasoningSummary.trim() &&
              <details className="rounded-xl border border-border/60 px-3 py-2 text-xs text-muted-foreground">
                <summary className="cursor-pointer">{tr('summary')}</summary>
                <p className="mt-2 whitespace-pre-wrap leading-5">{turn.reasoningSummary}</p>
              </details>}
            {typeof turn.result?.reply === 'string' && !!turn.result.reply &&
              <p className="w-fit max-w-[96%] whitespace-pre-wrap rounded-2xl rounded-tl-md bg-primary/[.055] px-3.5 py-2.5">{turn.result.reply}</p>}
            {['failed', 'running', 'cancelled', 'applied', 'pending_confirmation'].includes(turn.status)
              && !(pending && turn === turns.at(-1)) && !(notice === 'changed' && turn === turns.at(-1)) &&
              <p className="text-xs text-muted-foreground">{tr(turn.status === 'running' ? 'working' : turn.status)}</p>}
          </li>)}
          {!!outgoing && <li role="status" className="space-y-3">
            <p className="ml-auto w-fit max-w-[88%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-muted px-3.5 py-2.5 [overflow-wrap:anywhere]">{outgoing}</p>
            <p className="flex items-center gap-2 text-muted-foreground"><Icon name="sparkles" className="size-4 motion-safe:animate-pulse" />{tr('working')}</p>
          </li>}
        </ol>
      </>}
    </div>
    <div className="max-h-[58%] shrink-0 space-y-2 overflow-y-auto px-3 pb-3 text-sm">
      {pending && <div className="space-y-2 rounded-xl border border-destructive/30 p-3">
        <p role="alert" className="font-medium">{tr('delete')} · {pending.count}</p>
        <ul className="max-h-28 overflow-y-auto text-xs text-muted-foreground">{pending.titles.map((title, index) => <li className="break-words" key={index}>{title}</li>)}</ul>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="destructive" onClick={() => { setPending(undefined); void run(pending.apply); }}>{tr('confirm')}</Button>
          <Button size="sm" variant="outline" onClick={() => { setPending(undefined); void run(pending.cancel); }}>{tr('cancel')}</Button>
        </div>
      </div>}
      {notice && <p role="status" className="text-xs text-muted-foreground">{tr(notice)}</p>}
      {!sessions && (readOnly ? <p>{tr('readOnly')}</p> :
        <form className="space-y-2" onSubmit={event => { event.preventDefault(); send(); }}>
          <div className="flex items-center justify-between gap-2 px-1 text-xs text-muted-foreground">
            <span>{tr(selected ? 'selection' : 'canvas')}</span>
            {editing && <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => {
              setEditing(undefined); setPrompt('');
            }}>{tr('cancelEdit')}</Button>}
          </div>
          <div className="flex items-end gap-1 rounded-[1.4rem] border border-border bg-background p-1.5 shadow-sm focus-within:border-primary/60">
            <Button size="sm" variant={edit ? 'default' : 'secondary'} className="h-9 rounded-full px-2.5 text-xs" aria-label={tr('edit')}
              aria-pressed={edit} disabled={locked} onClick={() => setEdit(value => !value)}>{tr(edit ? 'modify' : 'ask')}</Button>
            <Textarea ref={input} aria-label={tr('message')} placeholder={tr('placeholder')} rows={1} value={outgoing && outgoing === prompt.trim() ? '' : prompt}
              className="max-h-[148px] min-h-9 flex-1 resize-none rounded-none border-0 px-1 py-2 text-sm focus-visible:ring-0"
              maxLength={4000} disabled={locked} onChange={event => setPrompt(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                  event.preventDefault(); send();
                }
              }} />
            {busy ? <Button variant="secondary" className="size-9 rounded-full" size="icon" onClick={stop} aria-label={tr('cancel')}>
              <span className="size-3 rounded-sm bg-foreground" /></Button> :
              <Button type="submit" size="icon" className="size-9 rounded-full" disabled={!prompt.trim() || !!pending} aria-label={tr('send')}>
                <Icon name="arrow-right" className="size-4 -rotate-90" /></Button>}
          </div>
          <p className="px-1 text-xs leading-4 text-muted-foreground">{tr('privacy')}</p>
        </form>)}
    </div>
  </aside>;
}
