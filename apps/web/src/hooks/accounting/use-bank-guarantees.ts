import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';
import { patchIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

export type GuaranteeKind = 'GIVEN' | 'RECEIVED';
export type GuaranteeStatus = 'ACTIVE' | 'RELEASED' | 'INVOKED' | 'CANCELLED';
export type GuaranteeState = 'ACTIVE' | 'EXPIRING' | 'CLAIM_PERIOD' | 'EXPIRED' | 'RELEASED' | 'INVOKED' | 'CANCELLED';

export type BankGuarantee = {
  id: string;
  kind: GuaranteeKind;
  guaranteeNumber: string;
  bankAccountId: string | null;
  bankAccount: { id: string; bankName: string; accountNumber: string } | null;
  bankName: string;
  branch: string | null;
  partyType: 'CUSTOMER' | 'SUPPLIER' | null;
  partyId: string | null;
  partyName: string | null;
  beneficiary: string;
  purpose: string | null;
  amount: string;
  issueDate: string;
  expiryDate: string;
  claimExpiryDate: string | null;
  marginMoney: string;
  charges: string;
  fixedDepositNumber: string | null;
  status: GuaranteeStatus;
  state: GuaranteeState;
  daysToExpiry: number | null;
  closedOn: string | null;
  notes: string | null;
};

type SideSummary = { active: number; activeAmount: string; expiring: number; lapsed: number; marginMoney: string };
export type GuaranteeRegister = { asOf: string; rows: BankGuarantee[]; summary: { given: SideSummary; received: SideSummary } };
export type GuaranteeFilters = { kind?: GuaranteeKind; status?: GuaranteeStatus | 'ALL'; expiringWithinDays?: number };

export type BankGuaranteeInput = {
  kind: GuaranteeKind;
  guaranteeNumber: string;
  bankAccountId?: string | null;
  bankName?: string;
  branch?: string;
  partyType?: 'CUSTOMER' | 'SUPPLIER' | null;
  partyId?: string | null;
  beneficiary: string;
  purpose?: string;
  amount: number;
  issueDate: string;
  expiryDate: string;
  claimExpiryDate?: string | null;
  marginMoney?: number;
  charges?: number;
  fixedDepositNumber?: string;
  notes?: string;
};

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const BASE = '/accounting/bank-guarantees';

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

export function useBankGuarantees(filters: GuaranteeFilters) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'bank-guarantees', tenant, filters],
    queryFn: async () =>
      unwrap<GuaranteeRegister>(
        await api.get(BASE, {
          params: {
            ...(filters.kind ? { kind: filters.kind } : {}),
            ...(filters.status ? { status: filters.status } : {}),
            ...(filters.expiringWithinDays ? { expiringWithinDays: filters.expiringWithinDays } : {}),
          },
        }),
      ),
  });
}

function useGuaranteeMutation<I, O>(fn: (input: I) => Promise<O>, optimistic?: (input: I) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({ mutationFn: fn, optimistic, onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }) });
}

export const useCreateBankGuarantee = () => useGuaranteeMutation(async (input: BankGuaranteeInput) => unwrap<BankGuarantee>(await api.post(BASE, input)));
export const useUpdateBankGuarantee = () =>
  useGuaranteeMutation(async ({ id, ...input }: { id: string } & Partial<Omit<BankGuaranteeInput, 'kind'>>) => unwrap<BankGuarantee>(await api.patch(`${BASE}/${id}`, input)), ({ id, ...input }) => patchIn(accountingKeys.all, id, input));
/** Releases, invokes or cancels an active guarantee. */
export const useCloseBankGuarantee = () =>
  useGuaranteeMutation(async ({ id, action, date, notes }: { id: string; action: 'release' | 'invoke' | 'cancel'; date?: string; notes?: string }) =>
    unwrap<BankGuarantee>(await api.post(`${BASE}/${id}/${action}`, { ...(date ? { date } : {}), ...(notes ? { notes } : {}) })), ({ id, action }) => patchIn(accountingKeys.all, id, { status: ({ release: 'RELEASED', invoke: 'INVOKED', cancel: 'CANCELLED' } as const)[action] }),
  );
