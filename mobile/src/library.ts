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
const conflict = '本地副本已变更，未覆盖。请先分享导出当前内容。';

export function columns(doc: WmindDocument) {
  const count = checkDocument(doc);
  const json = JSON.stringify(doc);
  if (new TextEncoder().encode(json).length > maxBytes) throw Error('导图超过 12 MB，请先导出或撤销。');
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
  function remove(entry: Entry) {
    if (!db.runSync('DELETE FROM maps WHERE key=? AND rev=?', entry.key, entry.rev).changes) throw Error(conflict);
  }
  function edit(key: string) {
    const row = db.getFirstSync<{ rev: number; body: string }>('SELECT rev,body FROM maps WHERE key=?', key);
    if (!row) throw Error('找不到本地导图。');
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
        state.setSave({ status: 'error', error: e instanceof Error ? e.message : '保存失败' });
        return false;
      }
    }
    const close = store.subscribe((state, prev) => {
      if (state.doc !== prev.doc) save();
    });
    return { key, store, save, close };
  }
  return { list, insert, remove, edit, db };
}
export type Library = ReturnType<typeof openLibrary>;
export type Session = ReturnType<Library['edit']>;
