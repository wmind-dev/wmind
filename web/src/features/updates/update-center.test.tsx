import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it } from 'vitest';
import i18n from '@/lib/i18n';
import { UpdateCenter, ManualUpdateButton } from './update-center';
import { updates } from './update-store';
import { vi } from 'vitest';

// Server rendering uses Zustand's initial snapshot. Supply the current state
// so the same production markup can be checked without a browser.
vi.mock('zustand', async () => ({
  ...(await vi.importActual('zustand')),
  useStore: (store: typeof updates, select = (s: ReturnType<typeof updates.getState>) => s) => select(store.getState()),
}));

beforeEach(async () => {
  updates.setState(updates.getInitialState(), true);
  await i18n.changeLanguage('zh-CN');
});

it('无升级时隐藏提示，保留「检查更新」操作', () => {
  expect(renderToStaticMarkup(<UpdateCenter />)).toBe('');
  expect(renderToStaticMarkup(<ManualUpdateButton />)).toContain('检查更新');
});

it('升级按钮提供版本和对话框语义，稍后仍可查看，安装完成后提示重启', async () => {
  updates.setState({ update: { enabled: true, available: true, version: '1.0', newVersion: '1.1', notes: '<b>notes</b>' } });
  const markup = renderToStaticMarkup(<UpdateCenter />);
  expect(markup).toContain('aria-label="升级 · 有新版本 1.1 可用"');
  expect(markup).toContain('aria-haspopup="dialog"');
  expect(markup).toContain('升级');
  expect(markup).not.toContain('<b>notes</b>');
  expect(updates.getState().open).toBe(false);
  updates.getState().show();
  updates.getState().markReady();
  updates.getState().close();
  expect(renderToStaticMarkup(<UpdateCenter />)).toContain('重启完成升级');
  await i18n.changeLanguage('en-US');
  expect(renderToStaticMarkup(<UpdateCenter />)).toContain('Restart to update');
});
