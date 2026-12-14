import assert from 'node:assert/strict';
import { test } from 'node:test';
import { showLibraryActions } from '../src/libraryScroll';

test('floating actions stay hidden until the whole toolbar scrolls away', () => {
  assert.equal(showLibraryActions(false, 100, 0), false);
  assert.equal(showLibraryActions(false, -32, 98), false);
  assert.equal(showLibraryActions(false, 109, 98), false);
  assert.equal(showLibraryActions(false, 110, 98), true);
});

test('small offset changes and resilient size changes do not flash actions', () => {
  assert.equal(showLibraryActions(true, 105, 98), true);
  assert.equal(showLibraryActions(true, 87, 98), true);
  assert.equal(showLibraryActions(true, 86, 98), false);
  assert.equal(showLibraryActions(false, 91, 98), false);
  assert.equal(showLibraryActions(true, 110, 144), false);
});
