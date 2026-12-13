import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/ui/icon';

const HIDDEN = 'wmind:canvas-tips:hidden';

/** 不弹窗、不抢首键；只有主动关闭才记住偏好。 */
export function CanvasTips({ onDismiss }: { onDismiss(): void }) {
  const { t } = useTranslation();
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem(HIDDEN) === '1'; } catch { return false; }
  });
  if (hidden) return null;
  return (
    <div className="pointer-events-none absolute inset-x-4 bottom-6 hidden justify-center md:flex">
      <div className="flex items-center gap-3 rounded-full border border-border bg-card/95 py-1 pl-4 pr-1 text-xs text-muted-foreground shadow-sm">
        {(['Tab', 'Enter'] as const).map((key) => (
          <span key={key} className="flex items-center gap-1.5">
            <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-foreground">{key}</kbd>
            {t(key === 'Tab' ? 'editor.tips.child' : 'editor.tips.sibling')}
          </span>
        ))}
        <span className="hidden border-l border-border pl-3 lg:inline">{t('editor.tips.drag')}</span>
        <button type="button" aria-label={t('editor.tips.dismiss')}
          className="pointer-events-auto grid size-7 place-items-center rounded-full hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => {
            setHidden(true);
            try { localStorage.setItem(HIDDEN, '1'); } catch { /* 受限存储下仍可关闭。 */ }
            onDismiss();
          }}>
          <Icon name="x" className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
