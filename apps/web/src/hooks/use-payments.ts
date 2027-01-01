import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { fetchAllCursorPages } from '@/lib/fetch-cursor-pages';

export type Payment = {
  id: string;
  receiptNumber: string;
  receiptDate: string;
  amount: string | number;
  method?: string | null;
  reference?: string | null;
  remarks?: string | null;
  /** Set when the receipt was reversed: it is kept, and counts for nothing. */
  reversedAt?: string | null;
  invoice?: {
    id: string;
    invoiceNumber: string;
    totalValue?: string | number;
    paidValue?: string | number;
    dueDate?: string | null;
    status?: string;
  };
};

export type CreatePaymentPayload = {
  receiptNumber?: string;
  receiptDate?: string;
  invoiceId: string;
  amount: number;
  method?: string;
  /** A receipt on a foreign-currency invoice: its rate to the base currency (left out: the company rate on its date). */
  exchangeRate?: number;
  reference?: string;
  remarks?: string;
  idempotencyKey?: string;
};

const keys = {
  all: ['payments'] as const,
  list: () => [...keys.all, 'list'] as const,
};

export function usePayments() {
  return useQuery({
    queryKey: keys.list(),
    queryFn: async () => {
      // Newest first, following the cursor (the API caps a page at 100).
      return fetchAllCursorPages<Payment>('/payments', { take: 100 });
    },
  });
}

export function useCreatePayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreatePaymentPayload) => {
      const res = await api.post('/payments', payload);
      return res.data.data as Payment;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

