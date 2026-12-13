import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useStore } from 'zustand';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { UpdateDialog } from './update-dialog';
import { updates, watchUpdates } from './update-store';

/** 只在桌面顶栏挂载。自动发现新版本时不抢走编辑器焦点。 */
export function UpdateCenter() {
  const { t } = useTranslation();
  const { update, open, ready, checking, show, close, markReady } = useStore(updates);
  useEffect(() => watchUpdates(updates, window, document), []);
  if (!update) return null;
  const label = t(ready ? 'desktop.update.restartHint' : 'desktop.update.hint');
  const title = ready ? t('desktop.update.ready') : t('desktop.update.available', { version: update.newVersion });
  return (
    <>
      <Button
        size="sm"
        className="mr-1 h-8 shrink-0 gap-1.5 rounded-full px-3 text-xs max-[359px]:mr-0 max-[359px]:size-8 max-[359px]:px-0"
        title={title}
        aria-label={`${label} · ${title}`}
        aria-haspopup="dialog"
        disabled={checking}
        onClick={show}
      >
        <Icon name={ready ? 'redo' : 'download'} className="size-3.5" />
        <span className="max-[359px]:sr-only">{label}</span>
      </Button>
      <UpdateDialog key={update.newVersion} update={update} open={open} onClose={close} onReady={markReady} />
    </>
  );
}

export function ManualUpdateButton() {
  const { t } = useTranslation();
  const checking = useStore(updates, (s) => s.checking);
  const check = async () => {
    try {
      const result = await updates.getState().check();
      if (!result.enabled) toast.info(t('desktop.update.unsupported'));
      else if (!result.available) toast.success(t('desktop.update.upToDate'));
      else updates.getState().show();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('desktop.update.error'));
    }
  };
  return (
    <Button variant="outline" loading={checking} onClick={() => void check()}>
      {checking ? t('desktop.update.checking') : t('desktop.update.check')}
    </Button>
  );
}
