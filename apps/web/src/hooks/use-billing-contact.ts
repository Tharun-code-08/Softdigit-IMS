import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';

const KEY = ['billing-contact'] as const;

/** The address that gets a copy of invoices and billing notices besides the owner (an accounts desk). */
export function useBillingContact() {
  return useQuery({
    queryKey: KEY,
    queryFn: async () => apiData<{ email: string | null }>(await api.get('/billing/contact')),
  });
}

export function useSetBillingContact() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (email: string | null) => apiData<{ email: string | null }>(await api.put('/billing/contact', { email })),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}
