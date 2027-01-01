import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { booksState, type BooksState } from '@/lib/books-state';
import { hasPermission } from '@/lib/permissions';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useAuthStore } from '@/store/authStore';

/** Whether the accounting reports can be shown, and if not, why. */
export function useBooks(): { state: BooksState; retry: () => void } {
  const config = useMobileConfig();
  const user = useAuthStore((s) => s.user);
  const module = config.data?.modules.accounting;
  const query = useQuery({
    // Shared with the financial year's start (hooks/use-party-money).
    queryKey: ['accounting-status'],
    enabled: module?.usable !== false && hasPermission(user, 'accounting:read'),
    retry: false,
    queryFn: async () => unwrapData<{ books?: string; fiscalYearStartMonth?: number }>((await api.get('/accounting/status')).data),
  });
  return {
    state: booksState({
      module,
      canReport: hasPermission(user, 'accounting:report'),
      status: { books: query.data?.books, loading: query.isLoading, error: query.error },
    }),
    retry: () => void query.refetch(),
  };
}
