import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { checked } from '@/lib/answer-check';
import { unwrapData } from '@/lib/envelope';
import { useIsOnline } from '@/lib/network';
import { previewContract } from '@/lib/preview-contract';
import { useDebounce } from '@/hooks/use-debounce';

/** One line as a preview or a saved document returns it (money as the server's decimal strings). */
export type ServerLine = {
  lineNo: number;
  /** Bill lines from a goods receipt may have none (their product's is shown). */
  description: string | null;
  quantity: string | number;
  uom?: string;
  unitPrice?: string | number;
  /** Supplier bills price their lines as a cost. */
  unitCost?: string | number;
  discountAmount?: string | number;
  gstRate?: string | number;
  taxableValue: string | number;
  cgstAmount: string | number;
  sgstAmount: string | number;
  igstAmount: string | number;
  cessAmount: string | number;
  lineValue: string | number;
};

export type ServerTotals = {
  totalValue: string | number;
  taxableValue: string | number;
  totalCgst: string | number;
  totalSgst: string | number;
  totalIgst: string | number;
  totalCess: string | number;
};

/**
 * The server's working-out of a document before it is saved (mobile 2.4): asked again a moment after the form
 * stops changing, while online. `payload` null means the form is not complete enough to ask. `isOfNow`: it was asked about the
 * form as it is now, and not as it was a moment ago.
 */
export function useDocumentPreview<T>(path: string, payload: object | null) {
  const online = useIsOnline();
  const wanted = payload ? JSON.stringify(payload) : null;
  const body = useDebounce(wanted, 600);
  const query = useQuery({
    queryKey: ['document-preview', path, body],
    queryFn: async () => {
      const { data } = await api.post(path, JSON.parse(body as string));
      const contract = previewContract(path);
      if (contract) checked(contract, data);
      return unwrapData<T>(data);
    },
    enabled: online && body !== null,
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 30_000,
  });
  return { ...query, isOfNow: body === wanted };
}
