import assert from 'node:assert/strict';
import test from 'node:test';
import { createDialogQueue } from '../src/dialogs';
import { layoutFor } from '../src/appearance';

test('sheet owns the active confirmation; dismiss and double press never run destructive action', () => {
  const q = createDialogQueue();
  let accepted = 0, cancelled = 0;
  const buttons = [{ style: 'destructive' as const, onPress: () => { accepted++; } },
    { style: 'cancel' as const, onPress: () => { cancelled++; } }];
  const sheet = Symbol();
  const close = q.attach(sheet);
  q.alert('first', 'test', buttons);
  q.alert('next', '', buttons, { cancelable: false });
  assert.equal(q.current(), undefined);
  const first = q.current(sheet)!;
  q.choose(first);
  q.choose(first, buttons[0]);
  assert.equal(accepted, 0);
  assert.equal(cancelled, 1);
  close();
  const next = q.current()!;
  assert.equal(next.title, 'next');
  q.choose(next);
  assert.equal(q.current(), next);
  q.choose(next, buttons[0]);
  q.choose(next, buttons[0]);
  assert.equal(accepted, 1);
  assert.equal(q.current(), undefined);
});

test('toast cannot block or replace a confirmation; cancellation uses the supplied dismiss handler once', () => {
  const q = createDialogQueue();
  let dismissed = 0;
  q.toast('done');
  const toast = q.current()!;
  q.alert('confirm', undefined, [], { onDismiss: () => { dismissed++; } });
  q.toast('ignore');
  q.choose(toast);
  const current = q.current()!;
  assert.equal(current.title, 'confirm');
  q.choose(current);
  q.choose(current);
  assert.equal(dismissed, 1);
});

test('folding, split screen, rotation and larger fonts use the available window', () => {
  const window = (width: number, height: number, fontScale = 1) => layoutFor({ width, height, fontScale });
  assert.equal(window(320, 800).compact, true);
  assert.equal(window(768, 1024).wide, true);
  assert.equal(window(1024, 768).landscape, true);
  assert.equal(window(500, 768).wide, false);
  assert.equal(window(760, 880, 1.25).wide, false);
  assert.ok(window(1920, 1200).widthLimit <= 1200);
});
