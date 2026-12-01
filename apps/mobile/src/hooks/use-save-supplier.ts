import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { supplierKeys } from '@/lib/query-keys';

/** Adds or changes a supplier (mobile 3.3, T3); an add is sent with a key so a retry never makes a twin (A17). */
export function useSaveSupplier() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, key, body }: { id?: string; key?: string; body: Record<string, string | null> }) =>
      unwrapData<{ id: string; supplierName: string }>(
        (id ? await api.patch(`/suppliers/${id}`, body) : await api.post('/suppliers', body, { headers: key ? { 'x-idempotency-key': key } : {} })).data,
      ),
    onSuccess: () => void qc.invalidateQueries({ queryKey: supplierKeys.all }),
  });
}
