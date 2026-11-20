import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

/** The query client the app runs with. */
export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      // 401/403/404 will not fix themselves on retry.
      queries: { retry: (count, error) => count < 2 && !/40[134]/.test(String((error as { response?: { status?: number } })?.response?.status)) },
    },
  });
}

/** The providers main.tsx wraps the app in; app-shell.test.tsx mounts the same ones. */
export function AppProviders({ client, children }: { client: QueryClient; children: ReactNode }) {
  return (
    <MantineProvider>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </MantineProvider>
  );
}
