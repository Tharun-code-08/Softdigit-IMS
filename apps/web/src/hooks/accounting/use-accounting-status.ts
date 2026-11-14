import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';

/** Where a company's books stand (GET /accounting/status). */
export type AccountingStatus = {
  books: 'NOT_SET_UP';
  baseCurrency: string;
  timeZone: string;
  fiscalYearStartMonth: number;
  currentFiscalYear: { label: string; start: string; end: string };
};

export const accountingKeys = {
  all: ['accounting'] as const,
  status: (tenant: string) => [...accountingKeys.all, 'status', tenant] as const,
};

export function useAccountingStatus() {
  const tenant = useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
  return useQuery({
    queryKey: accountingKeys.status(tenant),
    queryFn: async () => {
      const res = await api.get('/accounting/status');
      return (res.data?.data ?? res.data) as AccountingStatus;
    },
  });
}
