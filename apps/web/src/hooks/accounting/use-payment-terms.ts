import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';
import { addIn, draftRow, editIn, patchIn, useOptimisticMutation } from '@/lib/optimistic';

export type DueBasis = 'DAYS_AFTER_DOCUMENT' | 'DAYS_AFTER_MONTH_END';
export type TermsLine = { description: string | null; portionPercent: string; dueBasis: DueBasis; creditDays: number };
export type PaymentTerms = { id: string; name: string; isActive: boolean; items: (TermsLine & { id: string; lineNo: number })[] };
export type TermsInput = { name: string; isActive?: boolean; items: { description?: string; portionPercent: number; dueBasis: DueBasis; creditDays: number }[] };
export type TermsAssignment = { partyType: 'CUSTOMER' | 'SUPPLIER'; partyId: string; partyName: string; template: { id: string; name: string } };
export type ScheduleRow = { lineNo: number; description: string | null; dueDate: string; portionPercent: string; amount: string; paid: string; outstanding: string; terms: string | null };
export type PreviewRow = { lineNo: number; description: string | null; dueDate: string; portionPercent: string; amount: string };
export type ModeType = 'CASH' | 'BANK' | 'GENERAL';
export type ModeOfPayment = { id: string; name: string; type: ModeType; accountId: string | null; isActive: boolean; account: { id: string; code: string; name: string } | null };
export type ModeInput = { name: string; type: ModeType; accountId: string | null; isActive?: boolean };

export const DUE_BASIS_LABEL: Record<DueBasis, string> = { DAYS_AFTER_DOCUMENT: 'days after the document', DAYS_AFTER_MONTH_END: 'days after month end' };

export const termsKeys = {
  all: [...accountingKeys.all, 'terms'] as const,
  list: (tenant: string) => [...termsKeys.all, 'list', tenant] as const,
  assignments: (tenant: string) => [...termsKeys.all, 'assignments', tenant] as const,
  schedule: (tenant: string, type: string, id: string) => [...termsKeys.all, 'schedule', tenant, type, id] as const,
  modes: (tenant: string) => [...accountingKeys.all, 'modes', tenant] as const,
};

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

/** Payment terms templates. With `quiet`, a company without accounting gets an empty list instead of an error. */
export function usePaymentTerms(options: { enabled?: boolean; quiet?: boolean } = {}) {
  const tenant = useTenant();
  return useQuery({
    queryKey: termsKeys.list(tenant),
    queryFn: async () => {
      try {
        return unwrap<PaymentTerms[]>(await api.get('/accounting/payment-terms'));
      } catch (error) {
        if (options.quiet) return [] as PaymentTerms[];
        throw error;
      }
    },
    enabled: options.enabled ?? true,
    retry: options.quiet ? false : undefined,
  });
}

export function useTermsAssignments() {
  const tenant = useTenant();
  return useQuery({
    queryKey: termsKeys.assignments(tenant),
    queryFn: async () => unwrap<TermsAssignment[]>(await api.get('/accounting/payment-terms/assignments')),
  });
}

export function usePaymentSchedule(documentType: 'INVOICE' | 'SUPPLIER_BILL', documentId: string | undefined) {
  const tenant = useTenant();
  return useQuery({
    queryKey: termsKeys.schedule(tenant, documentType, documentId ?? ''),
    queryFn: async () => unwrap<ScheduleRow[]>(await api.get('/accounting/payment-schedules', { params: { documentType, documentId } })),
    enabled: Boolean(documentId),
  });
}

/** Modes of payment. With `quiet`, a company without accounting gets an empty list instead of an error. */
export function useModesOfPayment(options: { quiet?: boolean } = {}) {
  const tenant = useTenant();
  return useQuery({
    queryKey: termsKeys.modes(tenant),
    queryFn: async () => {
      try {
        return unwrap<ModeOfPayment[]>(await api.get('/accounting/modes-of-payment'));
      } catch (error) {
        if (options.quiet) return [] as ModeOfPayment[];
        throw error;
      }
    },
    retry: options.quiet ? false : undefined,
  });
}

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: accountingKeys.all });
}

export function useSaveTerms() {
  const invalidate = useInvalidate();
  return useOptimisticMutation({
    mutationFn: async (args: { id?: string; input: TermsInput }) =>
      unwrap<PaymentTerms>(args.id ? await api.put(`/accounting/payment-terms/${args.id}`, args.input) : await api.post('/accounting/payment-terms', args.input)),
    optimistic: ({ id, input }) => (id ? patchIn(accountingKeys.all, id, input) : []),
    onSuccess: invalidate,
  });
}

export function useAddDefaultTerms() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async () => unwrap<{ added: number }>(await api.post('/accounting/payment-terms/defaults', {})),
    onSuccess: invalidate,
  });
}

export function useAssignTerms() {
  const queryClient = useQueryClient();
  const invalidate = useInvalidate();
  return useOptimisticMutation({
    mutationFn: async (input: { partyType: 'CUSTOMER' | 'SUPPLIER'; partyId: string; paymentTermsTemplateId: string | null }) =>
      unwrap<unknown>(await api.put('/accounting/payment-terms/assignments', input)),
    optimistic: ({ partyType, partyId, paymentTermsTemplateId }) => {
      const template = queryClient.getQueriesData<PaymentTerms[]>({ queryKey: [...termsKeys.all, 'list'] }).flatMap(([, rows]) => rows ?? []).find((t) => t.id === paymentTermsTemplateId);
      const same = (row: TermsAssignment) => row.partyType === partyType && row.partyId === partyId;
      return editIn<TermsAssignment[]>([...termsKeys.all, 'assignments'], (rows) =>
        template ? rows.map((row) => (same(row) ? { ...row, template: { id: template.id, name: template.name } } : row)) : paymentTermsTemplateId ? rows : rows.filter((row) => !same(row)),
      );
    },
    onSuccess: invalidate,
  });
}

export function usePreviewTerms() {
  return useMutation({
    mutationFn: async (args: { id: string; documentDate: string; amount: number }) =>
      unwrap<PreviewRow[]>(await api.post(`/accounting/payment-terms/${args.id}/preview`, { documentDate: args.documentDate, amount: args.amount })),
  });
}

export function useSaveMode() {
  const invalidate = useInvalidate();
  return useOptimisticMutation({
    mutationFn: async (args: { id?: string; input: ModeInput }) =>
      unwrap<ModeOfPayment>(args.id ? await api.put(`/accounting/modes-of-payment/${args.id}`, args.input) : await api.post('/accounting/modes-of-payment', args.input)),
    optimistic: ({ id, input }) =>
      id ? patchIn(accountingKeys.all, id, input) : addIn([...accountingKeys.all, 'modes'], draftRow({ isActive: true, account: null, ...input })),
    onSuccess: invalidate,
  });
}

/** "50% now, 50% in 30 days" style summary of a template's lines. */
export function describeTerms(items: TermsLine[]): string {
  return items
    .map((i) => {
      const portion = `${Number(i.portionPercent)}%`;
      if (i.creditDays === 0 && i.dueBasis === 'DAYS_AFTER_DOCUMENT') return `${portion} on the document date`;
      return `${portion} ${i.creditDays} ${DUE_BASIS_LABEL[i.dueBasis]}`;
    })
    .join(', ');
}

/** Sum of portions (to 4 places) for the editor's 100% check. */
export const portionTotal = (portions: number[]) => Math.round(portions.reduce((s, p) => s + Math.round((Number(p) || 0) * 10000), 0)) / 10000;
