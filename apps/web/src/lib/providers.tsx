'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Toaster } from 'sonner';
import { useAuthStore } from '@/stores/auth-store';
import '@/lib/api-client';
import { installGlobalErrorCapture } from '@/lib/error-report';
import {
  clearPersistedQueryCache,
  hydratePersistedQueryCache,
  QUERY_PERSIST_MAX_AGE_MS,
  subscribeQueryCachePersistence,
} from '@/lib/query-persister';

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            gcTime: QUERY_PERSIST_MAX_AGE_MS,
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  const userId = useAuthStore((state) => (state.realUser ?? state.user)?.id ?? null);

  useEffect(() => installGlobalErrorCapture(), []);

  useEffect(() => {
    if (!userId) {
      void clearPersistedQueryCache();
      return;
    }
    void hydratePersistedQueryCache(client, userId);
    return subscribeQueryCachePersistence(client, () => {
      const state = useAuthStore.getState();
      return (state.realUser ?? state.user)?.id ?? null;
    });
  }, [client, userId]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    if (!window.isSecureContext && window.location.hostname !== 'localhost') return;
    void navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .catch(() => undefined);
  }, []);

  return (
    <QueryClientProvider client={client}>
      {children}
      <Toaster
        position="top-center"
        closeButton
        style={{ zIndex: 10000 }}
        toastOptions={{
          classNames: {
            toast: 'rounded-xl border border-border bg-card text-ink shadow-card',
            closeButton: 'border-border bg-card text-ink-muted hover:bg-canvas hover:text-ink',
          },
        }}
      />
    </QueryClientProvider>
  );
}
