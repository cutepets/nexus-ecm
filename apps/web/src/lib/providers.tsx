'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { Toaster } from 'sonner';

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false },
        },
      }),
  );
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
