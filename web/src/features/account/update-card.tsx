import { useTranslation } from 'react-i18next';
import { Panel } from '@/components/ui/panel';
import { ManualUpdateButton } from '@/features/updates/update-center';
import { desktopRuntime } from '@/lib/desktop';

export function UpdateCard() {
  const { t } = useTranslation();
  const version = desktopRuntime()?.version || '—';

  return (
    <Panel title={t('desktop.update.check')} bodyClassName="p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {t('desktop.update.current')}：<span className="font-medium text-foreground">v{version}</span>
        </p>
        <ManualUpdateButton />
      </div>
    </Panel>
  );
}
