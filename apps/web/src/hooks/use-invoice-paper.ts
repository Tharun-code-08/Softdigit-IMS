import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { editIn, useOptimisticMutation } from '@/lib/optimistic';

/** Paper invoice PDFs are laid out for: the top half of an A4 sheet (210 × 148.5 mm) or the full page. */
export type PaperSize = 'HALF_A4' | 'A4';

/** Company setting the server reads for every invoice and credit note PDF. */
export const INVOICE_PAPER_SIZE_KEY = 'documents.invoicePaperSize';
export const DEFAULT_INVOICE_PAPER: PaperSize = 'HALF_A4';

export const PAPER_LABEL: Record<PaperSize, string> = { HALF_A4: 'Half A4', A4: 'Full A4' };

/** How a download asks the server for a paper size. */
export const paperParam = (paper: PaperSize) => (paper === 'A4' ? 'a4' : 'half-a4');

const useTenant = () => useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');

/** The company's invoice paper: half A4 unless it chose full A4 (as on the server). */
export function useInvoicePaperSize(): PaperSize {
  const tenant = useTenant();
  const { data } = useQuery({
    queryKey: ['company-settings', tenant, INVOICE_PAPER_SIZE_KEY],
    queryFn: async (): Promise<PaperSize> => {
      try {
        const row = apiData<{ value: string }>(await api.get(`/company-settings/${INVOICE_PAPER_SIZE_KEY}`));
        return row?.value?.trim().toUpperCase() === 'A4' ? 'A4' : 'HALF_A4';
      } catch {
        // Not set yet (or not readable by this role): the server's default.
        return DEFAULT_INVOICE_PAPER;
      }
    },
    staleTime: 5 * 60_000,
  });
  return data ?? DEFAULT_INVOICE_PAPER;
}

export function useSetInvoicePaperSize() {
  const tenant = useTenant();
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (value: PaperSize) => api.put(`/company-settings/${INVOICE_PAPER_SIZE_KEY}`, { value }),
    optimistic: (value) => editIn<PaperSize>(['company-settings', tenant, INVOICE_PAPER_SIZE_KEY], () => value),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['company-settings'] }),
  });
}
