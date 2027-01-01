import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { customerKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';

export type SavedCustomer = { id: string; customerName: string };

/** A new customer; the key makes a retry return the one already added. */
export async function postCustomer(body: Record<string, string | null>, key: string): Promise<SavedCustomer> {
  return unwrapData<SavedCustomer>((await api.post('/customers', body, { headers: idempotencyHeaders(key) })).data);
}

/** Changes a customer. A second one with the same name in the shop is refused with the existing one's id. */
export function useUpdateCustomer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, body }: { id: string; body: Record<string, string | null> }) => unwrapData<SavedCustomer>((await api.patch(`/customers/${id}`, body)).data),
    onSuccess: () => void qc.invalidateQueries({ queryKey: customerKeys.all }),
  });
}
