import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { StepUpHost } from '@/components/StepUpDialog';
import { ToastProvider } from '@/components/ui/Toast';
import { useApplyTheme } from '@/lib/theme';

/** The query client the app runs with. */
export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      // 401/403/404 will not fix themselves on retry.
      queries: { retry: (count, error) => count < 2 && !/40[134]/.test(String((error as { response?: { status?: number } })?.response?.status)) },
    },
  });
}

function ThemeSync() {
  useApplyTheme();
  return null;
}

/** The providers main.tsx wraps the app in; app-shell.test.tsx mounts the same ones. */
export function AppProviders({ client, children }: { client: QueryClient; children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <ThemeSync />
        {children}
        {/* Release 13: asks for a code when a money or account change needs one. */}
        <StepUpHost />
      </ToastProvider>
    </QueryClientProvider>
  );
}
