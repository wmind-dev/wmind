import { createStore } from 'zustand/vanilla';
import { checkForUpdates, type UpdateCheck } from '@/lib/desktop';

const minute = 60_000;
const interval = 30 * minute;

interface UpdateState {
  update: UpdateCheck | null;
  open: boolean;
  checking: boolean;
  ready: boolean;
  disabled: boolean;
  checkedAt: number | null;
  failures: number;
  check: () => Promise<UpdateCheck>;
  show: () => void;
  close: () => void;
  markReady: () => void;
}

// 手动、定时、切回窗口与联网恢复共用一个在途请求和一个待安装版本。
export function createUpdates(request = checkForUpdates) {
  let pending: Promise<UpdateCheck> | null = null;
  return createStore<UpdateState>((set, get) => ({
    update: null, open: false, checking: false, ready: false, disabled: false, checkedAt: null, failures: 0,
    show: () => {
      if (get().update && !get().checking) set({ open: true });
    },
    close: () => set({ open: false }),
    markReady: () => set({ ready: true }),
    check() {
      if (pending) return pending;
      const { update, open, ready } = get();
      if (update && (open || ready)) return Promise.resolve(update);
      pending = Promise.resolve().then(request).then((result) => {
        set({
          update: result.enabled && result.available ? result : null,
          failures: 0,
          disabled: !result.enabled,
        });
        return result;
      }).catch((error: unknown) => {
        // 短时断网不代表上次发现的升级消失了。
        set((s) => ({ failures: s.failures + 1 }));
        throw error;
      }).finally(() => {
        pending = null;
        set({ checking: false, checkedAt: Date.now() });
      });
      set({ checking: true });
      return pending;
    },
  }));
}

export const updates = createUpdates();

export function watchUpdates(store: typeof updates, win: EventTarget, doc: EventTarget & { hidden: boolean }) {
  let timer: ReturnType<typeof setTimeout>;
  const paused = (s: UpdateState) => s.checking || s.open || s.ready || s.disabled;
  const check = () => {
    const state = store.getState();
    if (!paused(state)) void state.check().catch(() => undefined);
  };
  const schedule = () => {
    clearTimeout(timer);
    const state = store.getState();
    if (paused(state)) return;
    const delay = state.failures ? Math.min(interval, minute * 2 ** (state.failures - 1)) : interval;
    const remaining = state.checkedAt === null ? 3000 : state.checkedAt + delay - Date.now();
    timer = setTimeout(check, Math.max(0, remaining));
  };
  const resume = () => {
    const { checkedAt } = store.getState();
    if (!doc.hidden && checkedAt !== null && Date.now() - checkedAt >= 5 * minute) check();
  };
  const online = () => {
    const { checkedAt, failures } = store.getState();
    if (failures || checkedAt === null || Date.now() - checkedAt >= minute) check();
  };
  const unsubscribe = store.subscribe(schedule);
  schedule();
  win.addEventListener('online', online);
  win.addEventListener('focus', resume);
  doc.addEventListener('visibilitychange', resume);
  return () => {
    unsubscribe();
    clearTimeout(timer);
    win.removeEventListener('online', online);
    win.removeEventListener('focus', resume);
    doc.removeEventListener('visibilitychange', resume);
  };
}
