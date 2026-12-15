import type { AlertButton, AlertOptions } from 'react-native';

type Item = {
  title: string; message?: string; buttons: AlertButton[]; options?: AlertOptions; toast?: boolean;
};
// The frontmost sheet owns the dialog. Don't present another native controller behind it on iOS.
export function createDialogQueue() {
  const listeners = new Set<() => void>();
  const queue: Item[] = [];
  const sheets: symbol[] = [];
  const emit = () => listeners.forEach(fn => fn());
  function choose(item: Item, button?: AlertButton) {
    if (item !== queue[0]) return;
    if (!button && item.options?.cancelable === false) return;
    queue.shift();
    emit();
    if (button) button.onPress?.();
    else if (item.options?.onDismiss) item.options.onDismiss();
    else item.buttons.find(b => b.style === 'cancel')?.onPress?.();
  }
  return {
    alert(title: string, message?: string, buttons: AlertButton[] = [], options?: AlertOptions) {
      if (queue[0]?.toast) queue.shift();
      queue.push({ title, message, buttons, options });
      emit();
    },
    toast(title: string) {
      if (queue.length && !queue[0].toast) return;
      queue[0] = { title, buttons: [], toast: true };
      emit();
    },
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    attach(id: symbol) {
      sheets.push(id);
      emit();
      return () => { const index = sheets.indexOf(id); if (index !== -1) sheets.splice(index, 1); emit(); };
    },
    current: (id?: symbol) => sheets.at(-1) === id ? queue[0] : undefined,
    choose,
  };
}

export const GlassAlert = createDialogQueue();

// RN reports content and layout in logical points, sometimes rounded independently.
export function panelScrolls(viewport: number, content: number, scale: number) {
  return viewport > 0 && (content - viewport) * Math.max(1, scale) >= 1;
}

export function panelAllowsNativeMaterial(shown: boolean, front?: { toast?: boolean }) {
  return shown && (!front || front.toast === true);
}
