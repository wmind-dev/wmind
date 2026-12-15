import { changeTitleCommand } from '@/editor/commands/document';
import { defineCommand } from '@/editor/commands/types';
import { parseViewState } from '@/editor/model/view-state';
import { installLocalVersions } from './localVersions';
import { createLibrarySearch, LIBRARY_SEARCH_FIELDS, type SearchField } from './librarySearch';
import { ulid } from '@/editor/model/ids';
import type { WmindDocument } from '@/editor/model/types';
import { createEditorStore } from '@/editor/store/editor-store';
import { checkDocument, decodeMap, maxBytes } from './documents';

type Value = string | number;
export interface Storage {
  execSync(sql: string): void;
  runSync(sql: string, ...values: Value[]): { changes: number };
  getAllSync<T>(sql: string, ...values: Value[]): T[];
  getFirstSync<T>(sql: string, ...values: Value[]): T | null;
  getAllAsync?<T>(sql: string, ...values: Value[]): Promise<T[]>;
}
export type Entry = { key: string; title: string; updated: number; nodes: number; rev: number; sheets: number };
const conflict = 'conflict';
const previewNodes = 256, previewBytes = 384 * 1024;

export function columns(doc: WmindDocument) {
  const count = checkDocument(doc);
  const json = JSON.stringify(doc);
  if (new TextEncoder().encode(json).length > maxBytes) throw Error('saveLimit');
  return [doc.title, Date.now(), count, doc.sheets.length, json];
}

export function openLibrary(db: Storage) {
  db.execSync('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS maps (' +
    'key TEXT PRIMARY KEY, rev INTEGER NOT NULL, title TEXT NOT NULL, updated INTEGER NOT NULL,' +
    'nodes INTEGER NOT NULL, sheets INTEGER NOT NULL, body TEXT NOT NULL);');
  const history = installLocalVersions(db);
  const searchContent = createLibrarySearch(async (key, rev) => db.getAllAsync
    ? db.getAllAsync<SearchField>(LIBRARY_SEARCH_FIELDS, key, rev)
    : db.getAllSync<SearchField>(LIBRARY_SEARCH_FIELDS, key, rev));
  const opened = new Map<string, number>();
  const listeners = new Set<(key: string) => void>();
  const changed = (key: string) => listeners.forEach(listener => {
    try { listener(key); } catch { /* Observer failure cannot undo an already saved edit. */ }
  });
  function observe(listener: (key: string) => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }
  function list() {
    return db.getAllSync<Entry>('SELECT key,rev,title,updated,nodes,sheets FROM maps ORDER BY updated DESC,key DESC');
  }
  function insert(doc: WmindDocument) {
    // Local identities are independent even when importing the very same desktop file twice.
    const key = ulid();
    db.runSync('INSERT INTO maps(key,rev,title,updated,nodes,sheets,body) VALUES (?,1,?,?,?,?,?)',
      key, ...columns(doc));
    return key;
  }
  function snapshot(entry: Entry) {
    const row = db.getFirstSync<{ body: string }>('SELECT body FROM maps WHERE key=? AND rev=?', entry.key, entry.rev);
    if (!row) throw Error(conflict);
    const result = decodeMap(row.body);
    if (result.warnings.length) throw Error('unsupported');
    return result.document;
  }
  function preview(entry: Entry): WmindDocument | null {
    // The library is still metadata-only; do not transfer large bodies through SQLite's JS bridge.
    if (entry.nodes > previewNodes) return null;
    try {
      const row = db.getFirstSync<{ body: string }>(
        'SELECT body FROM maps WHERE key=? AND rev=? AND nodes<=? AND length(CAST(body AS BLOB))<=?',
        entry.key, entry.rev, previewNodes, previewBytes);
      if (row) return decodeMap(row.body).document;
    } catch { /* A decorative preview never blocks opening the original file. */ }
    return null;
  }
  function rename(entry: Entry, input: string) {
    const title = input.trim();
    if (!title || title === entry.title) return;
    const store = createEditorStore({ doc: snapshot(entry) });
    store.getState().dispatch(changeTitleCommand(title));
    const next = store.getState().doc;
    if (!db.runSync('UPDATE maps SET rev=rev+1,title=?,updated=?,nodes=?,sheets=?,body=? WHERE key=? AND rev=?',
      ...columns(next), entry.key, entry.rev).changes) throw Error(conflict);
    changed(entry.key);
  }
  function remove(entry: Entry) {
    if (!db.runSync('DELETE FROM maps WHERE key=? AND rev=?', entry.key, entry.rev).changes) throw Error(conflict);
  }
  function edit(key: string) {
    const row = db.getFirstSync<{ rev: number; body: string }>('SELECT rev,body FROM maps WHERE key=?', key);
    if (!row) throw Error('missingMap');
    let rev = row.rev;
    let closed = false;
    let rollbackInMemory = false;
    const store = createEditorStore({ doc: decodeMap(row.body).document, historyLimit: 64, coalesceWindowMs: 0 });
    function save() {
      const state = store.getState();
      try {
        const result = db.runSync('UPDATE maps SET rev=rev+1,title=?,updated=?,nodes=?,sheets=?,body=? WHERE key=? AND rev=?',
          ...columns(state.doc), key, rev);
        if (!result.changes) throw Error(conflict);
        rev++;
        state.markSaved(state.version, state.revision);
        changed(key);
        return true;
      } catch (e) {
        state.setSave({ status: 'error', error: e instanceof Error ? e.message : 'saveFailed' });
        return false;
      }
    }
    const unsubscribe = store.subscribe((state, prev) => {
      if (!rollbackInMemory && state.doc !== prev.doc) save();
    });
    opened.set(key, (opened.get(key) ?? 0) + 1);
    function close() {
      if (closed) return;
      closed = true;
      const remaining = (opened.get(key) ?? 1) - 1;
      if (remaining) opened.set(key, remaining);
      else opened.delete(key);
      unsubscribe();
      changed(key);
    }
    function restoreLocalVersion(source: number, editorRevision: number, expectedRev: number) {
      const before = store.getState();
      const savedRev = rev;
      if (closed || before.save.status === 'error' || before.revision !== editorRevision || rev !== expectedRev)
        throw Error(conflict);
      const previous = history.read(key, source);
      const ids = previous.sheets.map(sheet => sheet.id);
      const active = ids.includes(before.sheetId) ? before.sheetId : ids[0];
      const viewState = parseViewState({
        activeSheetId: active,
        sheets: { ...previous.viewState?.sheets, ...before.doc.viewState?.sheets },
      }, ids);
      try {
        before.dispatch(defineCommand({
          type: 'mobile.localVersion.restore', label: '恢复本机版本',
          apply(draft) {
            Object.assign(draft, previous, { id: before.doc.id, viewState });
            return { select: [] };
          },
        }));
        // The ordinary writer above uses WHERE rev=expected. On conflict no DB
        // row or history changed; also restore the open draft and undo stacks.
        if (store.getState().save.status === 'error') throw Error(conflict);
        if (active !== before.sheetId) store.getState().setSheet(active);
      } catch (error) {
        if (rev === savedRev) {
          rollbackInMemory = true;
          try { store.setState(before, true); } finally { rollbackInMemory = false; }
        }
        throw error;
      }
    }
    return { key, store, save, close, restoreLocalVersion,
      localVersions: (page = 1) => history.list(key, page), readLocalVersion: (rev: number) => history.read(key, rev),
    };
  }
  return { list, insert, remove, edit, db, snapshot, preview, searchContent, rename, observe, historySite: history.useSite, updateHistorySite: history.updateSite, isEditing: (key: string) => opened.has(key) };
}
export type Library = ReturnType<typeof openLibrary>;
export type Session = ReturnType<Library['edit']>;

// Persistence, not editor initialization, determines whether an AI preview can be discarded.
export function insertAndOpenCopy(doc: WmindDocument, insert: (doc: WmindDocument) => string, open: (key: string) => void):
  { saved: false; error: unknown } | { saved: true; openFailure?: { error: unknown } } {
  let key: string;
  try { key = insert(doc); }
  catch (error) { return { saved: false, error }; }
  try { open(key); }
  catch (error) { return { saved: true, openFailure: { error } }; }
  return { saved: true };
}
