import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { customerKeys } from '@/lib/query-keys';

/**
 * Adds or changes a customer (mobile 3.2, R4). A second customer with the same name in the shop is refused with
 * the existing one's id, so a retried add never makes a twin.
 */
export function useSaveCustomer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, shopId, body }: { id?: string; shopId?: string; body: Record<string, string | null> }) =>
      unwrapData<{ id: string; customerName: string }>(
        (id ? await api.patch(`/customers/${id}`, body) : await api.post('/customers', { ...body, ...(shopId ? { shopId } : {}) })).data,
      ),
    onSuccess: () => void qc.invalidateQueries({ queryKey: customerKeys.all }),
  });
}
