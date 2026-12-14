/** Server timestamps come from RFC 3339 Nano; Date alone loses sub-ms order. */
export function cursorKey(value: string) {
  const parts = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?(Z|[+-]\d\d:\d\d)$/.exec(value);
  if (!parts) throw Error('Invalid sync cursor');
  const utc = new Date(parts[1] + parts[3]).toISOString();
  return utc.slice(0, 19) + '.' + (parts[2] ?? '').padEnd(9, '0') + 'Z';
}

export const originCursor = '1970-01-01T00:00:00Z';
export type AutoResult = { pulled: number; pushed: number; conflicts: number; failed: number; deferred: number; more: boolean };
export type AutoState = { running: boolean; last?: number; error?: boolean; result?: AutoResult };
const idle: AutoState = { running: false };

type Ports = {
  sync: (signal: AbortSignal, progress: () => void) => Promise<AutoResult>;
  notify: (state: AutoState) => void;
  progress: () => void;
  timer?: { start: (callback: () => void, delay: number) => unknown; stop: (id: unknown) => void };
  now?: () => number;
};
export function automaticSync({ sync, notify, progress, now = Date.now, timer = {
  start: setTimeout, stop: id => clearTimeout(id as ReturnType<typeof setTimeout>),
} }: Ports) {
  let account: number | undefined;
  let foreground = false;
  let disposed = false;
  let job: AbortController | undefined;
  let planned: { id: unknown; at: number } | undefined;
  let failures = 0;
  let state: AutoState = idle;
  let pending = false;
  const enabled = () => !disposed && foreground && account !== undefined;
  const update = (next: AutoState) => { state = next; notify(state); };
  function stopTimer() {
    if (planned) timer.stop(planned.id);
    planned = undefined;
  }
  function schedule(delay: number) {
    if (!enabled() || (planned && planned.at <= now() + delay)) return;
    stopTimer();
    planned = { at: now() + delay, id: timer.start(() => { planned = undefined; void start(); }, delay) };
  }
  async function start() {
    if (!enabled()) return;
    if (job) { pending = true; return; }
    const own = new AbortController();
    const generation = account;
    job = own;
    pending = false;
    const matches = () => enabled() && generation === account && !own.signal.aborted;
    update({ ...state, running: true });
    let next = 60_000;
    try {
      const result = await sync(own.signal, () => { if (matches()) progress(); });
      if (matches()) {
        failures = 0;
        if (result.failed) next = 60_000;
        else if (result.more) next = 500;
        update({ running: false, last: result.failed || result.deferred ? state.last : now(), result });
      }
    } catch {
      if (matches()) {
        update({ ...state, running: false, error: true });
        next = Math.min(60_000, 5_000 * 2 ** Math.min(4, failures++));
      }
    } finally {
      job = undefined;
      if (matches()) progress();
      if (enabled()) schedule(pending || own.signal.aborted ? 0 : next);
    }
  }

  return {
    account(next: number | undefined) {
      if (account === next) return;
      account = next;
      job?.abort();
      stopTimer();
      failures = 0;
      update(idle);
      schedule(0);
    },
    foreground(value: boolean) {
      if (foreground === value) return;
      foreground = value;
      if (value) schedule(0);
      else { stopTimer(); job?.abort(); if (state.running) update({ ...state, running: false }); }
    },
    dirty() { if (!failures) schedule(10_000); },
    retry() { schedule(0); },
    dispose() { disposed = true; stopTimer(); job?.abort(); },
  };
}
