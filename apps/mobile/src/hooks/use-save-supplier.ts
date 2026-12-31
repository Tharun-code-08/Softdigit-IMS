import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { supplierKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';

export type SavedSupplier = { id: string; supplierName: string };

/** A new supplier; the key makes a retry return the one already added. */
export async function postSupplier(body: Record<string, string | null>, key: string): Promise<SavedSupplier> {
  return unwrapData<SavedSupplier>((await api.post('/suppliers', body, { headers: idempotencyHeaders(key) })).data);
}

/** Changes a supplier. */
export function useUpdateSupplier() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, body }: { id: string; body: Record<string, string | null> }) => unwrapData<SavedSupplier>((await api.patch(`/suppliers/${id}`, body)).data),
    onSuccess: () => void qc.invalidateQueries({ queryKey: supplierKeys.all }),
  });
}
