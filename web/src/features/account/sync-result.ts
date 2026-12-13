import { toast } from 'sonner';
import i18n from '@/lib/i18n';
import type { SyncResult } from '@/lib/desktop';

// 整库请求是 200 并不代表每一张都同步了，包括重启前遗留的冲突。
export function notifySyncResult(result: SyncResult) {
  if (result.Failed?.length) toast.error(i18n.t('desktop.sync.failed'));
  if (result.Conflicts?.length) toast.warning(i18n.t('desktop.sync.conflicts'));
  if (!result.Failed?.length && !result.Conflicts?.length) {
    toast.success(i18n.t('desktop.sync.done', { pulled: result.Pulled, pushed: result.Pushed, deleted: result.Deleted }));
  }
}
