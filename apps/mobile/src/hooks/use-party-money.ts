import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { formatMoney } from '@/lib/format';
import { toPartyFinance, toStatement, statementUrl, type PartyType } from '@/lib/party-money';
import { DEFAULT_FY_START_MONTH, type DateRange } from '@/lib/periods';
import { hasPermission } from '@/lib/permissions';
import { useInFront } from '@/hooks/use-in-front';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useAuthStore } from '@/store/authStore';

/** Formats amounts in the workspace's accounting currency (from `/me/config`). */
export function useMoney(): (value: string | number | null | undefined) => string {
  const config = useMobileConfig();
  const currency = config.data?.regional?.currency ?? 'INR';
  return (value) => formatMoney(value ?? 0, currency);
}

/** A customer's or supplier's money panel from the server. */
export function usePartyFinance(type: PartyType, id: string) {
  const mayRead = useAuthStore((state) => hasPermission(state.user, 'shop:read'));
  const queryKey = ['party-finance', type, id];
  return useQuery({
    queryKey,
    enabled: !!id && mayRead,
    subscribed: useInFront(queryKey),
    queryFn: async () => toPartyFinance(unwrapData((await api.get(`/finance/${type === 'CUSTOMER' ? 'customers' : 'suppliers'}/${id}`)).data)),
  });
}

/** A statement for a period: opening balance, entries with a running balance, closing balance. */
export function useStatement(type: PartyType, id: string, range: DateRange | null, shop: { id?: string; ready: boolean } = { ready: true }) {
  const queryKey = ['statement', type, id, range?.from, range?.to, shop.id];
  return useQuery({
    queryKey,
    enabled: !!id && !!range && shop.ready,
    subscribed: useInFront(queryKey),
    queryFn: async () => toStatement(unwrapData((await api.get(statementUrl(type, id, range!, shop.id))).data)),
  });
}

/** What this person may do with statements and reports, as the server would allow it. */
export function useAccountingAccess() {
  const config = useMobileConfig();
  const user = useAuthStore((s) => s.user);
  const usable = (key: string) => config.data?.modules[key]?.usable !== false;
  return {
    statements: usable('reports') && hasPermission(user, 'report:view'),
    statementPdf: usable('accounting') && hasPermission(user, 'accounting:read'),
    reports: usable('accounting') && hasPermission(user, 'accounting:report'),
    accountingRead: usable('accounting') && hasPermission(user, 'accounting:read'),
  };
}

/** The month the workspace's financial year starts in (April when the setting is not readable). */
export function useFiscalYearStart(): number {
  const { accountingRead } = useAccountingAccess();
  const query = useQuery({
    // It stays in use behind another page too: once it is forgotten, the periods there would begin in April for everybody.
    queryKey: ['accounting-status'],
    enabled: accountingRead,
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: async () => unwrapData<{ fiscalYearStartMonth?: number }>((await api.get('/accounting/status')).data),
  });
  const month = query.data?.fiscalYearStartMonth;
  return typeof month === 'number' && month >= 1 && month <= 12 ? month : DEFAULT_FY_START_MONTH;
}
