import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { editIn, useOptimisticMutation } from '@/lib/optimistic';

/** A customer's or supplier's finance panel (apps plan S13): GET /finance/customers/:id or /finance/suppliers/:id. */

export type PartyKind = 'customer' | 'supplier';
export type PartyOpenDocument = { id: string; number: string; kind: string; documentDate: string; dueDate: string | null; daysOverdue: number; open: string };
export type PartyFinance = {
  partyType: 'CUSTOMER' | 'SUPPLIER';
  partyId: string;
  partyName: string;
  asOf: string;
  open: { open: string; openCount: number; overdue: string; overdueCount: number; dueIn7Days: string; dueIn7DaysCount: number } | null;
  documents: PartyOpenDocument[];
  creditLimit: string | null;
  creditAvailable: string | null;
  paymentTerms: string | null;
  gstin: string | null;
  pan: string | null;
  tdsSection: { id: string; code: string; name: string } | null;
};

const body = <T,>(res: { data: unknown }) => apiData<T>(res);

export const partyFinanceKey = (kind: PartyKind, id: string) => ['finance', kind, id] as const;

export function usePartyFinance(kind: PartyKind, id: string | undefined) {
  return useQuery({
    queryKey: partyFinanceKey(kind, id ?? ''),
    queryFn: async () => body<PartyFinance>(await api.get(`/finance/${kind}s/${id}`)),
    enabled: Boolean(id),
    retry: false,
  });
}

/** Sets or removes a customer's credit limit; needs accounting:approve. */
export function useSetCreditLimit(customerId: string) {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (creditLimit: number | null) => body<{ id: string; creditLimit: string | null }>(await api.put(`/customers/${customerId}/credit-limit`, { creditLimit })),
    optimistic: (creditLimit) =>
      editIn<PartyFinance>(partyFinanceKey('customer', customerId), (finance) => ({ ...finance, creditLimit: creditLimit === null ? null : String(creditLimit) })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: partyFinanceKey('customer', customerId) });
      void qc.invalidateQueries({ queryKey: ['customers'] });
    },
  });
}
