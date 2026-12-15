import assert from 'node:assert/strict';
import { test } from 'node:test';
import { composerHeight } from '../src/ai/composerLayout';
import { chatCopy } from '../src/ai/chatCopy';

test('AI composer opens on one line, grows with native wrapping and resets on empty', () => {
  assert.deepEqual(composerHeight(0, 1, 800), { height: 44, scroll: false });
  assert.deepEqual(composerHeight(61, 1, 800), { height: 61, scroll: false });
  assert.deepEqual(composerHeight(104, 1, 800), { height: 104, scroll: true });
  assert.deepEqual(composerHeight(400, 1, 800), { height: 104, scroll: true });
  assert.deepEqual(composerHeight(0, 1, 800), { height: 44, scroll: false });
});

test('short windows cap the composer at two lines without shrinking accessible text', () => {
  assert.deepEqual(composerHeight(400, 1, 420), { height: 60, scroll: true });
  assert.deepEqual(composerHeight(0, 2, 420), { height: 60, scroll: false });
  assert.deepEqual(composerHeight(400, 2, 420), { height: 104, scroll: true });
  assert.deepEqual(composerHeight(Number.NaN, 1, 420), { height: 44, scroll: false });
});

test('the icon-only menu, send and mode controls have names in both locales', () => {
  for (const pack of Object.values(chatCopy)) {
    for (const name of ['menu', 'back', 'ask', 'edit', 'switchAsk', 'switchEdit', 'history', 'send'] as const) {
      assert.ok(pack[name].trim(), name);
    }
    assert.notEqual(pack.ask, pack.edit);
  }
});
