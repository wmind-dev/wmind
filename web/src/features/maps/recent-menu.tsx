import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type HTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/ui/icon';
import { isTextContext } from '@/lib/context-menu';
import { cn } from '@/lib/utils';
import type { MapCardAction } from './map-card';

interface MenuRequest {
  uid?: string;
  x: number;
  y: number;
  anchor: HTMLElement;
}

function requestAt(root: HTMLElement, target: HTMLElement, point?: { x: number; y: number }): MenuRequest {
  const card = target.closest<HTMLElement>('[data-map-uid]');
  const anchor = target.closest<HTMLElement>('a,button') ?? card?.querySelector('a') ?? root;
  const rect = anchor.getBoundingClientRect();
  return { uid: card?.dataset.mapUid, anchor, x: point?.x ?? rect.left, y: point?.y ?? rect.bottom };
}

/** Events from dialogs can bubble through a React portal. Only handle the library itself. */
function libraryTarget(root: HTMLElement, target: EventTarget): target is HTMLElement {
  return target instanceof Element && root.contains(target) &&
    !target.closest('input, textarea, select, [contenteditable], [role="combobox"], [role="dialog"]') &&
    (!!target.closest('[data-map-uid]') || !target.closest('a,button'));
}

export function useRecentMenu() {
  const { t } = useTranslation();
  const [current, setCurrent] = useState<MenuRequest | null>(null);
  const hold = useRef<{ id: number; x: number; y: number; timer: number } | null>(null);
  const suppressClick = useRef(false);
  const cancel = useCallback(() => {
    if (hold.current) window.clearTimeout(hold.current.timer);
    hold.current = null;
  }, []);
  const close = useCallback((restore: boolean) => {
    if (restore) current?.anchor.focus({ preventScroll: true });
    setCurrent(null);
  }, [current]);

  useEffect(() => {
    window.addEventListener('scroll', cancel, true);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('scroll', cancel, true);
      window.removeEventListener('blur', cancel);
      cancel();
    };
  }, [cancel]);

  const startHold = (event: ReactPointerEvent<HTMLDivElement>) => {
    cancel();
    suppressClick.current = false;
    const { currentTarget: root, target, clientX: x, clientY: y } = event;
    if (event.pointerType !== 'touch' || !event.isPrimary || !libraryTarget(root, target) || target.closest('button')) return;
    const timer = window.setTimeout(() => {
      hold.current = null;
      if (!target.isConnected || window.getSelection()?.isCollapsed === false) return;
      suppressClick.current = true;
      setCurrent(requestAt(root, target, { x, y }));
    }, 550);
    hold.current = { id: event.pointerId, x, y, timer };
  };
  const events: HTMLAttributes<HTMLDivElement> = {
    onPointerDownCapture: startHold,
    onPointerUpCapture: cancel,
    onPointerCancelCapture: cancel,
    onPointerMoveCapture: event => {
      const start = hold.current;
      if (start && (start.id !== event.pointerId || Math.hypot(start.x - event.clientX, start.y - event.clientY) > 9)) cancel();
    },
    onClickCapture: event => {
      // Touch release can synthesize a click on the newly mounted portal item
      // directly under the finger. Consume that click too. A fresh pointerdown
      // (including on the portal) resets the flag; keyboard clicks have detail=0.
      if (suppressClick.current && event.detail > 0) {
        event.preventDefault();
        event.stopPropagation();
        suppressClick.current = false;
      }
    },
    onContextMenu: event => {
      const { currentTarget: root, target, clientX: x, clientY: y } = event;
      const touching = hold.current !== null;
      cancel();
      if (event.defaultPrevented || !libraryTarget(root, target) || isTextContext(event.nativeEvent)) return;
      event.preventDefault();
      if (touching) suppressClick.current = true;
      setCurrent(requestAt(root, target, { x, y }));
    },
    onKeyDown: event => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
      if (!libraryTarget(event.currentTarget, event.target) || window.getSelection()?.isCollapsed === false) return;
      event.preventDefault();
      setCurrent(requestAt(event.currentTarget, event.target));
    },
  };
  const trigger = (uid: string, title: string, disabled: boolean) => {
    const open = current?.uid === uid;
    const label = t('maps.actions.more', { title });
    return (
      <button type="button" aria-label={label} title={label} aria-expanded={open} aria-haspopup="menu"
        disabled={disabled} data-map-more
        onClick={event => {
          if (open) close(true);
          else setCurrent(requestAt(event.currentTarget, event.currentTarget));
        }}
        className="grid size-9 shrink-0 place-items-center rounded-xl border border-border/60 bg-card/95 text-muted-foreground shadow-sm hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
        <Icon name="more" className="size-5" />
      </button>
    );
  };
  return { current, events, close, trigger };
}

export function RecentMenu({ request, label, actions, close }: {
  request: MenuRequest; label: string; actions: MapCardAction[]; close: (restore: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = ref.current!;
    const { x, y, anchor } = request;
    const place = () => {
      const rect = menu.getBoundingClientRect();
      menu.style.left = Math.max(8, Math.min(x, innerWidth - rect.width - 8)) + 'px';
      menu.style.top = Math.max(8, Math.min(y, innerHeight - rect.height - 8)) + 'px';
    };
    place();
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      const node = event.target as Node;
      if (!menu.contains(node) && !(anchor.hasAttribute('data-map-more') && anchor.contains(node))) close(false);
    };
    const leave = () => close(false);
    // A scroll used to bring the link into view may be delivered after contextmenu.
    // Dismiss only if the anchor has actually moved since the menu opened.
    const origin = anchor.getBoundingClientRect();
    const scroll = (event: Event) => {
      if (menu.contains(event.target as Node)) return;
      const next = anchor.getBoundingClientRect();
      if (origin.top !== next.top || origin.left !== next.left) leave();
    };
    const resize = new ResizeObserver(place);
    resize.observe(menu);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', place);
    window.addEventListener('blur', leave);
    return () => {
      resize.disconnect();
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('blur', leave);
    };
  }, [request, close]);

  return createPortal(
    <div ref={ref} role="menu" aria-label={label}
      className="fixed left-0 top-0 z-50 max-h-[calc(100dvh-16px)] w-60 max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded-2xl border border-border/80 bg-popover p-1.5 text-popover-foreground shadow-xl"
      onContextMenu={event => event.preventDefault()}
      onKeyDown={event => {
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (event.key === 'Escape' || event.key === 'Tab') {
          if (event.key === 'Escape') event.preventDefault();
          event.stopPropagation();
          close(true);
        } else if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
          event.preventDefault();
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
            (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
          buttons[next]?.focus();
        }
      }}>
      {actions.map(action => (
        <div key={action.label} className={action.tone === 'danger' ? 'mt-1 border-t border-border pt-1' : ''}>
          <button type="button" role="menuitem" tabIndex={-1}
            className={cn('flex min-h-9 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent pointer-coarse:min-h-11',
              action.tone === 'danger' && 'text-destructive hover:bg-destructive/10 focus-visible:bg-destructive/10')}
            onClick={() => { close(true); action.onClick(); }}>
            <Icon name={action.icon} className="size-4 shrink-0" />{action.label}
          </button>
        </div>
      ))}
    </div>, document.body,
  );
}
