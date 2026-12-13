import assert from 'node:assert/strict';
import test from 'node:test';
import { diagnostic, libraryStep } from '../src/diagnostics';

test('home, preview and editor errors do not imply database failure; trace is safe to copy', () => {
  const e = new TypeError('builder.dispose is not a function; /user/private/财务.wmind');
  e.stack = e.message + '\n  at secretName (address at index.android.bundle:1:24568)\n' +
    ' at exec (file:///private/a.ts:22:49) SELECT * FROM maps; my-private-content';
  for (const area of ['editor', 'preview', 'library'] as const) {
    assert.equal(diagnostic(area, e).trace, area + ' · MISSING_DISPOSE · 1:24568');
  }
  assert.equal(diagnostic('preview', 'secret').trace, 'preview · UNKNOWN');
});

test('storage diagnosis identifies the failed step and distinguishes full disk from other failures', () => {
  for (const stage of ['db-open', 'db-read'] as const) {
    for (const reason of ['SQLITE_FULL', 'SQLITE_BUSY', 'SQLITE_CANTOPEN', 'SQLITE_CORRUPT']) {
      assert.throws(() => libraryStep(stage, () => { throw Error(reason + ': private SQL or path'); }),
        e => diagnostic('library', e).trace === stage + ' · ' + reason);
    }
    assert.equal(libraryStep(stage, () => 'ok'), 'ok');
  }
});
