import { isDemo } from '@/lib/demo/mode';
import { useQuery } from '@tanstack/react-query';
import { fetchDesktopStatus, isDesktop } from '@/lib/desktop';
import { siteKeys } from '@/features/site/use-site-config';
import { aiApi, type DesktopAIAddress } from './api';

export function useDesktopAIConnection(active = true) {
  const desktop = isDesktop();
  const status = useQuery({
    queryKey: ['desktop', 'status'], queryFn: fetchDesktopStatus, enabled: active && desktop, staleTime: 10_000,
  });
  const cloud = status.isError ? undefined : status.data?.cloud;
  const target: DesktopAIAddress | undefined = cloud?.connected && cloud.serverUrl && cloud.aiScope
    ? { scope: cloud.aiScope, serverUrl: cloud.serverUrl }
    : undefined;
  // A saved but expired cloud session is not equivalent to choosing local AI.
  return { target, local: !desktop || (!!cloud && !cloud.connected && !cloud.serverUrl), pending: active && desktop && status.isLoading };
}

export function useAISource(localEnabled: boolean) {
  const { target, local } = useDesktopAIConnection();
  const remote = useQuery({
    queryKey: [...siteKeys.config, 'desktop-ai', target?.scope],
    queryFn: ({ signal }) => aiApi.available(target!, signal),
    enabled: !!target, staleTime: 10_000, retry: false,
  });
  const key = target?.scope ?? (local ? 'local' : undefined);
  return { key, target, enabled: !isDemo && (target ? !remote.isError && remote.data === true : local && localEnabled) };
}
