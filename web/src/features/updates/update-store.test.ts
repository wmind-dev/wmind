import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdateCheck } from '@/lib/desktop';
import { createUpdates, watchUpdates } from './update-store';

const available: UpdateCheck = { enabled: true, available: true, version: '1.0', newVersion: '1.1' };
const latest = { enabled: true, available: false, version: '1.0' };
const minute = 60_000;
let win: EventTarget;
let doc: EventTarget & { hidden: boolean };
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  win = new EventTarget();
  doc = Object.assign(new EventTarget(), { hidden: false });
});
afterEach(() => {
  stop?.();
  vi.useRealTimers();
});

function setup(check: () => Promise<UpdateCheck>) {
  const store = createUpdates(check);
  stop = watchUpdates(store, win, doc);
  return store.getState;
}

describe('桌面升级入口', () => {
  it('首屏延迟 3 秒，运行中每 30 分钟自动发现升级，不自动打开弹窗', async () => {
    const check = vi.fn().mockResolvedValueOnce(latest).mockResolvedValue(available);
    const state = setup(check);
    await vi.advanceTimersByTimeAsync(2999);
    expect(check).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(check).toHaveBeenCalledTimes(1);
    expect(state().update).toBeNull();
    await vi.advanceTimersByTimeAsync(30 * minute);
    expect(check).toHaveBeenCalledTimes(2);
    expect(state()).toMatchObject({ update: available, open: false });
    state().show();
    expect(state().open).toBe(true);
    await vi.advanceTimersByTimeAsync(31 * minute);
    expect(check).toHaveBeenCalledTimes(2);
    state().close();
    expect(state()).toMatchObject({ update: available, open: false });
    await vi.advanceTimersByTimeAsync(1);
    expect(check).toHaveBeenCalledTimes(3);
    state().show();
    state().markReady();
    state().close();
    await vi.advanceTimersByTimeAsync(65 * minute);
    expect(check).toHaveBeenCalledTimes(3);
    expect(state().ready).toBe(true);
  });

  it('窗口恢复、联网与手动检查共用在途请求；隐藏或卸载不误触发', async () => {
    let resolve!: (result: UpdateCheck) => void;
    const check = vi.fn().mockResolvedValueOnce(latest).mockImplementation(() => new Promise<UpdateCheck>((done) => { resolve = done; }));
    const state = setup(check);
    await vi.advanceTimersByTimeAsync(3000 + 6 * minute);
    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(check).toHaveBeenCalledTimes(1);
    doc.hidden = false;
    doc.dispatchEvent(new Event('visibilitychange'));
    win.dispatchEvent(new Event('focus'));
    win.dispatchEvent(new Event('online'));
    const manual = state().check();
    await vi.advanceTimersByTimeAsync(0);
    expect(check).toHaveBeenCalledTimes(2);
    resolve(available);
    await expect(manual).resolves.toEqual(available);
    expect(state().update).toEqual(available);
    win.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(1);
    expect(check).toHaveBeenCalledTimes(2);
    stop();
    await vi.advanceTimersByTimeAsync(60 * minute);
    win.dispatchEvent(new Event('online'));
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('短暂故障不撤销已有提示，失败后按 1、2 分钟退避，恢复网络马上重试', async () => {
    const check = vi.fn().mockResolvedValueOnce(available).mockRejectedValue(new Error('offline'));
    const state = setup(check);
    await vi.advanceTimersByTimeAsync(3000 + 30 * minute);
    expect(state().update).toEqual(available);
    await vi.advanceTimersByTimeAsync(minute - 1);
    expect(check).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(check).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(2 * minute - 1);
    expect(check).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(check).toHaveBeenCalledTimes(4);
    check.mockResolvedValue(latest);
    win.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(1);
    expect(check).toHaveBeenCalledTimes(5);
    expect(state().update).toBeNull();
  });

  it('不支持自动更新的构建停止轮询，手动入口仍可使用', async () => {
    const check = vi.fn().mockResolvedValue({ ...latest, enabled: false });
    const state = setup(check);
    await vi.advanceTimersByTimeAsync(70 * minute);
    win.dispatchEvent(new Event('online'));
    expect(check).toHaveBeenCalledTimes(1);
    await state().check();
    expect(check).toHaveBeenCalledTimes(2);
    expect(state().update).toBeNull();
  });
});
