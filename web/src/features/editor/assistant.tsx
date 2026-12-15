import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { captureAIEdit, prepareAIEdit } from '@/editor/commands/ai-edit';
import { useEditorStoreApi, useEditor } from '@/editor/store/use-editor';
import { apiRequest, getAccessToken, getSessionGeneration } from '@/lib/api/client';
import { fetchDesktopStatus, fetchMapSources, isDesktop, REMOTE_API_BASE } from '@/lib/desktop';

type Session = { uid: string; mapUid: string; sheetId: string; kind: string; version: number; title: string };
type Reply = { requestId: string; sequence: number; status: string; mapVersion?: number; prompt: string; result?: { reply?: string; operations?: unknown } };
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
    base: REMOTE_API_BASE, headers: { 'X-Wmind-AI-Scope': cloud.aiScope },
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
  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (live.current) return;
    const active = new AbortController();
    live.current = active; setBusy(true); setNotice('');
    try { await task(active.signal); }
    catch { if (!active.signal.aborted) setNotice('failed'); }
    finally { if (live.current === active) { live.current = null; if (!active.signal.aborted) setBusy(false); } }
  }
  function clear() {
    session.current = null; setSessions(undefined); setTurns([]); setReadOnly(false); setNotice('');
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
  function resume(item: Session) {
    void run(async signal => {
      const a = await target(uid); connected(a);
      if (!owns(item, a.mapUid, store.getState().sheetId)) return;
      const result = await apiRequest<Detail>(path + '/' + item.uid, { ...a.options, signal });
      if (signal.aborted || (await target(uid)).scope !== a.scope || !owns(result.session, a.mapUid, store.getState().sheetId)) return;
      session.current = result.session; setTurns(result.messages.reverse()); setSessions(undefined); setReadOnly(!result.canContinue);
    });
  }
  function send() {
    const text = prompt.trim();
    if (!text || pending || readOnly) return;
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
      const requestId = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('');
      const receipt = await apiRequest<Reply>(path + '/' + saved.uid + '/messages', { ...options, method: 'POST',
        body: { requestId, prompt: text, expectedVersion: saved.version, expectedMapVersion: map.version,
          allowEdits: edit, context: snapshot.context } });
      if (signal.aborted) return;
      if (receipt.requestId !== requestId || receipt.mapVersion !== map.version || receipt.sequence !== saved.version + 1) throw Error('receipt');
      const bound = async () => { const fresh = await target(uid); return fresh.scope === a.scope && fresh.mapUid === a.mapUid && current(); };
      if (!await bound() || !current()) { setNotice('stale'); return; }
      session.current = { ...saved, version: receipt.sequence };
      setTurns(previous => [...previous.slice(-119), receipt]); setPrompt('');
      if (!['ready','pending_confirmation'].includes(receipt.status) || !receipt.result) { setNotice('failed'); return; }
      const ops = receipt.result.operations;
      if (!Array.isArray(ops)) throw Error('schema');
      if (!ops.length) return;
      if (!edit || snapshot.context.truncated && ops.some(op => op?.op === 'delete' || op?.op === 'move')) throw Error('scope');
      const plan = prepareAIEdit(snapshot, { operations: ops });
      const mark = async (status: string, writeSignal: AbortSignal) => {
        await apiRequest(path + '/' + saved.uid + '/messages/' + requestId,
          { ...a.options, method: 'PATCH', body: { status }, signal: writeSignal });
      };
      async function apply(confirmed: boolean, writeSignal: AbortSignal) {
        if (!await bound() || writeSignal.aborted || !current()) { setNotice('stale'); return; }
        const remote = await apiRequest<{ version:number }>('/maps/' + encodeURIComponent(a.mapUid), { ...options, signal: writeSignal });
        if (writeSignal.aborted || !current() || remote.version !== map.version) { setNotice('stale'); return; }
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
  return <Modal open title={t('editorAssistant.title')} description={t('editorAssistant.privacy')} onClose={() => {
    live.current?.abort(); close();
  }} size="lg">
    <div className="space-y-3 px-5 py-4">
      <p className="text-sm">{tr(selected ? 'selection' : 'canvas')}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={busy || !!pending} onClick={() => list(1)}>{t('editorAssistant.history')}</Button>
        <Button type="button" variant="outline" disabled={busy || !!pending} onClick={clear}>{t('editorAssistant.new')}</Button>
      </div>
      {sessions && <div className="flex flex-wrap gap-2">
        {!sessions.length && <p>{t('editorAssistant.empty')}</p>}
        {sessions.map(item => <Button type="button" key={item.uid} disabled={busy} onClick={() => resume(item)}>{item.title}</Button>)}
        {more && <Button type="button" disabled={busy} onClick={() => list(page + 1)}>{t('editorAssistant.more')}</Button>}
      </div>}
      {!!turns.length && <ol className="max-h-72 overflow-y-auto space-y-2" aria-live="polite">
        {turns.map(turn => <li className="rounded-md bg-muted p-2 whitespace-pre-wrap break-words" key={turn.requestId}>
          <strong>{t('editorAssistant.you')}: </strong>{turn.prompt}
          <p>{typeof turn.result?.reply === 'string' ? turn.result.reply : ''}</p>
        </li>)}
      </ol>}
      {pending && <div className="rounded-md border p-3 space-y-2">
        <p role="alert">{t('editorAssistant.delete')} — {pending.count}</p>
        <ul>{pending.titles.map((title, index) => <li key={index}>{title}</li>)}</ul>
        <div className="flex gap-2"><Button type="button" onClick={() => {
          setPending(undefined); void run(pending.apply);
        }}>{t('editorAssistant.confirm')}</Button>
        <Button type="button" variant="outline" onClick={() => {
          setPending(undefined); void run(pending.cancel);
        }}>{t('editorAssistant.cancel')}</Button></div>
      </div>}
      {notice && <p role="status">{tr(notice)}</p>}
      {readOnly ? <p>{t('editorAssistant.readOnly')}</p> :
        <form className="space-y-2" onSubmit={event => { event.preventDefault(); send(); }}>
          <label className="flex items-center gap-2"><input type="checkbox" checked={edit} disabled={busy || !!pending}
            onChange={event => setEdit(event.target.checked)} />{t('editorAssistant.edit')}</label>
          <textarea aria-label={t('editorAssistant.message')} className="w-full rounded border bg-background p-2" rows={3}
            maxLength={4000} disabled={busy || !!pending} value={prompt} onChange={event => setPrompt(event.target.value)} />
          {busy ? <Button type="button" variant="outline" onClick={() => { live.current?.abort(); live.current = null; setBusy(false); }}>{t('editorAssistant.cancel')}</Button>
            : <Button type="submit" disabled={!prompt.trim() || !!pending}>{t('editorAssistant.send')}</Button>}
        </form>}
    </div>
  </Modal>;
}
