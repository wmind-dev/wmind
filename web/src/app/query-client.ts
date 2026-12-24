import { isDemo } from '@/lib/demo/mode';
import { QueryClient } from '@tanstack/react-query';
import { isDesktop } from '@/lib/desktop';

export function createAppQueryClient() {
  // WebView 的 offline 事件只表示外网不可用，不应让进程内的读写一直暂停。
  const networkMode = (isDemo || isDesktop()) ? 'always' : 'online';
  return new QueryClient({
    defaultOptions: {
      queries: { networkMode, retry: 1, refetchOnWindowFocus: false, staleTime: 30_000 },
      mutations: { networkMode, retry: 0 },
    },
  });
}
