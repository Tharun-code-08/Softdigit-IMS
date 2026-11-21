import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';

export type OpeningSectionKey = 'STOCK' | 'RECEIVABLES' | 'PAYABLES' | 'RECEIVED_NOT_BILLED';

export type OpeningLine = {
  accountId: string;
  accountCode: string;
  accountName: string;
  shopId: string | null;
  shopName: string | null;
  partyType: 'CUSTOMER' | 'SUPPLIER' | null;
  partyId: string | null;
  partyName: string | null;
  debit: string;
  credit: string;
  detail: string;
};

export type OpeningSection = {
  key: OpeningSectionKey;
  title: string;
  description: string;
  lines: OpeningLine[];
  total: { debit: string; credit: string };
  entries: { id: string; entryNumber: string; status: 'DRAFT' | 'PENDING_APPROVAL' | 'POSTED' | 'CANCELLED'; totalDebit: string }[];
  locked: boolean;
};

export type OpeningProposal = {
  books: 'SETTING_UP' | 'ACTIVE';
  asOf: string;
  sections: OpeningSection[];
  unvaluedStock: { shopId: string; shopName: string; productId: string; productCode: string; productName: string; quantity: string; stockValue: string; suggestedUnitCost: string }[];
  unattributedReturns: { returnId: string; returnNumber: string; shopName: string; supplierName: string; amount: string }[];
  temporaryOpening: { accountId: string | null; balance: string };
  pendingOpenings: number;
};

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);

export function useOpeningProposal() {
  const tenant = useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
  return useQuery({
    queryKey: [...accountingKeys.all, 'opening-balances', tenant],
    queryFn: async () => unwrap<OpeningProposal>(await api.get('/accounting/opening-balances')),
  });
}

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: accountingKeys.all });
}

export function useGenerateOpeningDrafts() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (input: { sections: OpeningSectionKey[]; postingDate?: string }) =>
      unwrap<{ created: { section: OpeningSectionKey; id: string; entryNumber: string; totalDebit: string }[]; skipped: { section: OpeningSectionKey; reason: string }[] }>(
        await api.post('/accounting/opening-balances/drafts', input),
      ),
    onSuccess: invalidate,
  });
}

export function useCloseTemporaryOpening() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (input: { equityAccountId: string }) =>
      unwrap<{ id: string; entryNumber: string; totalDebit: string }>(await api.post('/accounting/opening-balances/close-temporary', input)),
    onSuccess: invalidate,
  });
}

export function useConfirmUnitCost() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (input: { shopId: string; productId: string; unitCost: number }) =>
      unwrap<{ stockValue: string }>(await api.post('/accounting/opening-balances/unit-cost', input)),
    onSuccess: invalidate,
  });
}
