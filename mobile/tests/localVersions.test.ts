import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openLibrary, type Storage } from '../src/library';
import { createDocument } from '@/editor/model/create';
import { addChildCommand } from '@/editor/commands/topic';
import { changeTitleCommand } from '@/editor/commands/document';

const connection = () => {
  const sql = new DatabaseSync(':memory:');
  const db: Storage = {
    execSync: statement => sql.exec(statement),
    runSync: (statement, ...params) => ({ changes: Number(sql.prepare(statement).run(...params).changes) }),
    getAllSync: (statement, ...params) => sql.prepare(statement).all(...params) as never,
    getFirstSync: (statement, ...params) => (sql.prepare(statement).get(...params) ?? null) as never,
  };
  return { sql, db, lib: openLibrary(db) };
};

test('local history keeps ten previous versions; view-only saves neither add nor trim history', () => {
  const { sql, lib } = connection();
  const key = lib.insert(createDocument({ title: 'S0' }));
  const edit = lib.edit(key);
  for (let i = 1; i <= 12; i++) edit.store.getState().dispatch(changeTitleCommand('S' + i));
  assert.deepEqual(edit.localVersions().items.map(x => x.title), Array.from({ length: 10 }, (_, i) => 'S' + (11 - i)));
  const current = edit.store.getState();
  current.saveCanvasView(current.sheetId, { centerX: 40, centerY: 20, zoom: 1.3 });
  edit.save();
  assert.equal(edit.localVersions().items.length, 10);
  assert.equal(edit.localVersions().items[0].title, 'S11');
  const home = { server: 'https://fixture.test', uid: 'owner' };
  lib.historySite(home);
  assert.equal(lib.updateHistorySite({ ...home, uid: 'other' }, 1), false);
  assert.equal(lib.updateHistorySite(home, 1), true);
  assert.equal(edit.localVersions().items.length, 10);
  edit.store.getState().dispatch(changeTitleCommand('S13'));
  assert.deepEqual(edit.localVersions().items.map(x => x.title), ['S12']);
  lib.historySite();
  assert.equal(edit.localVersions().retention, 10);
  edit.close();
  lib.remove(lib.list()[0]);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM local_map_versions').get()?.n, 0);
  sql.close();
});

test('local restore double CAS keeps original as history, works offline and undoes in one step', () => {
  const { sql, lib } = connection();
  const doc = createDocument({ title: 'Old' });
  // Embedded attachment metadata travels with the whole immutable snapshot.
  doc.sheets[0].rootTopic.notes.plain = 'Kept note';
  const key = lib.insert(doc);
  const edit = lib.edit(key);
  edit.store.getState().dispatch(changeTitleCommand('Current'));
  const state = edit.store.getState();
  const root = state.doc.sheets[0].rootTopic.id;
  state.dispatch(addChildCommand(root, 'Current branch'));
  const list = edit.localVersions();
  assert.equal(edit.readLocalVersion(1).sheets[0].rootTopic.notes.plain, 'Kept note');
  assert.throws(() => edit.restoreLocalVersion(1, state.revision, list.currentRev!), /conflict/);
  edit.restoreLocalVersion(1, edit.store.getState().revision, list.currentRev!);
  assert.equal(edit.store.getState().doc.title, 'Old');
  assert.equal(edit.localVersions().items[0].title, 'Current');
  edit.store.getState().undo();
  assert.equal(edit.store.getState().doc.title, 'Current');
  assert.equal(edit.store.getState().doc.sheets[0].rootTopic.children.attached.length, 1);
  const stale = lib.edit(key);
  edit.store.getState().dispatch(changeTitleCommand('Newer'));
  const older = stale.store.getState();
  assert.throws(() => stale.restoreLocalVersion(1, older.revision, list.currentRev! + 2), /conflict/);
  assert.equal(stale.store.getState().doc, older.doc);
  assert.equal(lib.list()[0].title, 'Newer');
  assert.equal(edit.localVersions().items[0].title, 'Current');
  edit.close(); stale.close();sql.close();
});
