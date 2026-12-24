import { isDemo } from '@/lib/demo/mode';
import { isDesktop } from '@/lib/desktop';
import { OfflineBanner } from './offline-banner';
import { useState, type PropsWithChildren } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { useBrowserLocaleSync } from './locale-store';
import { useSystemThemeSync } from './theme-store';
import { createAppQueryClient } from './query-client';
import { SiteHead } from '@/features/site/site-head';

export function Providers({ children }: PropsWithChildren) {
  const [queryClient] = useState(createAppQueryClient);

  // 系统深色模式变化的订阅只装一次：挂在 Providers 而不是每个页面，
  // 否则路由切换会反复解绑/重绑，切页瞬间的变化会漏掉。
  useSystemThemeSync();
  // 语言同理：`system` 档下浏览器语言变了要跟着切，订阅也只装一次。
  useBrowserLocaleSync();

  return (
    <QueryClientProvider client={queryClient}>
      <SiteHead />
      {children}
      {!isDemo && !isDesktop() && <OfflineBanner />}
      <Toaster position="bottom-right" richColors />
    </QueryClientProvider>
  );
}
