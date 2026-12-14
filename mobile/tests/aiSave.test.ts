import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newMap } from '../src/documents';
import { insertAndOpenCopy } from '../src/library';

test('a failed insert does not open or complete the preview; retry saves a copy', () => {
  const doc = newMap('AI preview');
  const full = Error('SQLITE_FULL');
  let opened = 0;
  assert.deepEqual(insertAndOpenCopy(doc, () => { throw full; }, () => { opened++; }), { saved: false, error: full });
  assert.equal(opened, 0);
  assert.deepEqual(insertAndOpenCopy(doc, value => {
    assert.equal(value, doc);
    return 'local';
  }, key => { assert.equal(key, 'local'); opened++; }), { saved: true });
  assert.equal(opened, 1);
});

test('a committed insert is reported as saved even if opening its editor fails', () => {
  const noEditor = Error('Cannot open saved map');
  let inserts = 0;
  const outcome = insertAndOpenCopy(newMap('Paid generation'), () => {
    inserts++;
    return 'persisted';
  }, () => { throw noEditor; });
  assert.deepEqual(outcome, { saved: true, openFailure: { error: noEditor } });
  assert.equal(inserts, 1);
});
