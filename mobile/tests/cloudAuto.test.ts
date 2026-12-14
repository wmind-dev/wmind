import assert from 'node:assert/strict';
import test from 'node:test';
import { automaticSync, cursorKey, type AutoResult, type AutoState } from '../src/cloud/auto';

test('cursor preserves sub-millisecond order and equal timestamp comparisons across trailing-zero forms', () => {
  const first = cursorKey('2026-12-14T07:31:00.000001Z');
  const later = cursorKey('2026-12-14T07:31:00.000002Z');
  assert.ok(first < later);
  assert.equal(first, cursorKey('2026-12-14T07:31:00.000001000+00:00'));
  assert.throws(() => cursorKey('not a date'));
});


const complete: AutoResult = { pulled: 2, pushed: 0, conflicts: 0, failed: 0, deferred: 0, more: false };
const flush = () => new Promise<void>(resolve => setImmediate(resolve));

function scheduler(sync: Parameters<typeof automaticSync>[0]['sync']) {
  let now = 100, key = 0;
  const tasks = new Map<number, { callback: () => void; delay: number }>();
  const states: AutoState[] = [];
  const runner = automaticSync({
    sync, progress: () => {}, now: () => now,
    notify: state => states.push(state),
    timer: { start: (callback, delay) => { tasks.set(++key, { callback, delay }); return key; },
      stop: id => { tasks.delete(id as number); } },
  });
  function nextDelay() {
    assert.ok(tasks.size <= 1, 'triggers share a single timer');
    return [...tasks.values()][0]?.delay;
  }
  async function next(delay: number) {
    assert.equal(nextDelay(), delay);
    const [[id, task]] = [...tasks];
    tasks.delete(id);
    now += delay;
    task.callback();
    await flush();
  }
  return { runner, states, nextDelay, next };
}

test('foreground and established accounts trigger one pass; incomplete sign-in does not', async () => {
  const received: AbortSignal[] = [];
  const { runner, states, nextDelay, next } = scheduler(async signal => { received.push(signal); return complete; });
  runner.foreground(true);
  runner.retry();
  assert.equal(nextDelay(), undefined);
  runner.account(1);
  runner.retry();
  await next(0);
  assert.equal(received.length, 1);
  assert.ok(states.some(state => state.running));
  assert.equal(states.at(-1)?.result?.pulled, 2);
  assert.equal(nextDelay(), 60_000);
  runner.dirty();
  runner.dirty();
  await next(10_000);
  assert.equal(received.length, 2);
  runner.foreground(false);
  assert.equal(nextDelay(), undefined);
  runner.foreground(true);
  await next(0);
  assert.equal(received.length, 3);
  runner.account(undefined);
  runner.dispose();
});

test('background, logout and replacement cancel in-flight passes; late results cannot leak to another account', async () => {
  const received: AbortSignal[] = [];
  let finish!: (result: AutoResult) => void;
  const { runner, states, nextDelay, next } = scheduler(signal => {
    received.push(signal);
    return new Promise(resolve => { finish = resolve; });
  });
  runner.account(1);
  runner.foreground(true);
  await next(0);
  runner.foreground(false);
  assert.equal(received[0].aborted, true);
  finish(complete);
  await flush();
  assert.equal(nextDelay(), undefined);
  assert.equal(states.at(-1)?.result, undefined);
  runner.foreground(true);
  await next(0);
  runner.account(2);
  assert.equal(received[1].aborted, true);
  finish(complete);
  await flush();
  await next(0);
  assert.equal(received.length, 3);
  runner.account(undefined);
  assert.equal(received[2].aborted, true);
  finish(complete);
  await flush();
  assert.equal(nextDelay(), undefined);
  assert.deepEqual(states.at(-1), { running: false });
});

test('transient failures are rate limited; manual retry works and success restores polling', async () => {
  let attempts = 0;
  const { runner, states, nextDelay, next } = scheduler(async () => {
    if (++attempts < 3) throw Error('offline');
    return complete;
  });
  runner.account(1);
  runner.foreground(true);
  await next(0);
  assert.equal(states.at(-1)?.error, true);
  await next(5000);
  runner.dirty();
  assert.equal(nextDelay(), 10_000);
  runner.retry();
  await next(0);
  assert.equal(states.at(-1)?.error, undefined);
  assert.equal(nextDelay(), 60_000);
  runner.dispose();
});
