import assert from 'node:assert/strict';
import test from 'node:test';
import { createDialogQueue, panelAllowsNativeMaterial } from '../src/dialogs';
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

test('compact panels ignore pixel rounding but scroll genuine overflow after window or text-size changes', async () => {
  const { panelScrolls } = await import('../src/dialogs');
  assert.equal(panelScrolls(0, 0, 3), false);
  assert.equal(panelScrolls(0, 510, 3), false);
  assert.equal(panelScrolls(510, 0, 3), false);
  assert.equal(panelScrolls(400, 399, 3), false);
  assert.equal(panelScrolls(400, 400.28, 3), false);
  assert.equal(panelScrolls(400, 401, 3), true);
  assert.equal(panelScrolls(400, 400.99, 1), false);
  assert.equal(panelScrolls(260, 400, 3), true);
  assert.equal(panelScrolls(720, 400, 3), false);
  assert.equal(panelScrolls(720, 850, 3), true);
});

test('a blocking alert owns the only native material; a toast does not take it over', () => {
  const queue = createDialogQueue();
  const host = Symbol();
  const detach = queue.attach(host);
  assert.equal(panelAllowsNativeMaterial(false, queue.current(host)), false);
  queue.toast('Saved');
  assert.equal(panelAllowsNativeMaterial(true, queue.current(host)), true);
  queue.alert('Delete?', undefined, [], { cancelable: false });
  const item = queue.current(host)!;
  queue.choose(item);
  assert.equal(panelAllowsNativeMaterial(true, queue.current(host)), false);
  queue.choose(item, { text: 'Cancel', style: 'cancel' });
  assert.equal(panelAllowsNativeMaterial(true, queue.current(host)), true);
  detach();
});
