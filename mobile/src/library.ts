import { changeTitleCommand } from '@/editor/commands/document';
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
  }
  function remove(entry: Entry) {
    if (!db.runSync('DELETE FROM maps WHERE key=? AND rev=?', entry.key, entry.rev).changes) throw Error(conflict);
  }
  function edit(key: string) {
    const row = db.getFirstSync<{ rev: number; body: string }>('SELECT rev,body FROM maps WHERE key=?', key);
    if (!row) throw Error('missingMap');
    let rev = row.rev;
    const store = createEditorStore({ doc: decodeMap(row.body).document, historyLimit: 64, coalesceWindowMs: 0 });
    function save() {
      const state = store.getState();
      try {
        const result = db.runSync('UPDATE maps SET rev=rev+1,title=?,updated=?,nodes=?,sheets=?,body=? WHERE key=? AND rev=?',
          ...columns(state.doc), key, rev);
        if (!result.changes) throw Error(conflict);
        rev++;
        state.markSaved(state.version, state.revision);
        return true;
      } catch (e) {
        state.setSave({ status: 'error', error: e instanceof Error ? e.message : 'saveFailed' });
        return false;
      }
    }
    const close = store.subscribe((state, prev) => {
      if (state.doc !== prev.doc) save();
    });
    return { key, store, save, close };
  }
  return { list, insert, remove, edit, db, snapshot, preview, rename };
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
