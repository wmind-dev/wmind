import { describe, expect, it, vi } from 'vitest';
import { isTextContext, installContextMenuGuard } from './context-menu';

function menu({
  control = false,
  editable = false,
  selected = false,
  media = false,
  intersects = true,
  x = 15,
  button = 2,
}: {
  control?: boolean; editable?: boolean; selected?: boolean; media?: boolean;
  intersects?: boolean; x?: number; button?: number;
} = {}) {
  const range = { intersectsNode: () => intersects, getClientRects: () =>
    [{ left: 10, right: 20, top: 10, bottom: 20 }] };
  const selection = { isCollapsed: !selected, toString: () => selected ? '选中文字' : '',
    rangeCount: 1, getRangeAt: () => range };
  const target = {
    nodeType: 1,
    ownerDocument: { getSelection: () => selection },
    matches: (rule: string) => rule.startsWith('img') ? media : control,
    isContentEditable: editable,
  };
  const root = { contains: (node: unknown) => node === target };
  const event = {
    defaultPrevented: false,
    preventDefault: vi.fn(),
    composedPath: () => [target, root],
    target, clientX: x, clientY: 15, button,
  };
  return { event, root };
}

describe('context menus', () => {
  function textContext(options?: Parameters<typeof menu>[0]) {
    return isTextContext(menu(options).event as unknown as MouseEvent);
  }

  it('lets text editors and textarea/input controls use native editing, including the keyboard menu', () => {
    expect(textContext({ control: true, button: 0 })).toBe(true);
    expect(textContext({ editable: true })).toBe(true);
    expect(textContext()).toBe(false);
  });

  it('allows selected text only when the pointer or keyboard targets its range', () => {
    expect(textContext({ selected: true })).toBe(true);
    expect(textContext({ selected: true, x: 100 })).toBe(false);
    expect(textContext({ selected: true, media: true })).toBe(false);
    expect(textContext({ selected: true, intersects: false })).toBe(false);
    expect(textContext({ selected: true, x: 100, button: 0 })).toBe(true);
    expect(textContext({ selected: true, intersects: false, button: 0 })).toBe(false);
  });

  it('scopes browser suppression to the application and leaves component menus untouched', () => {
    const { event, root } = menu();
    let handler!: (e: MouseEvent) => void;
    const win = { addEventListener: vi.fn((_type, fn) => { handler = fn; }),
      removeEventListener: vi.fn() };
    const uninstall = installContextMenuGuard(win as unknown as Window, root as unknown as HTMLElement);
    const dispatch = () => handler(event as unknown as MouseEvent);
    event.defaultPrevented = true;
    dispatch();
    expect(event.preventDefault).not.toHaveBeenCalled();
    event.defaultPrevented = false;
    dispatch();
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    const outside = menu();
    // Another part of the page has no relationship with our React root.
    handler(outside.event as unknown as MouseEvent);
    expect(outside.event.preventDefault).not.toHaveBeenCalled();
    uninstall();
    expect(win.removeEventListener).toHaveBeenCalledWith('contextmenu', handler);
  });
});
