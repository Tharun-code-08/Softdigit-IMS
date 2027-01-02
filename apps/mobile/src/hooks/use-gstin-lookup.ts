import { useMutation } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { toGstinDetails, type GstinDetails } from '@/lib/gstin';

/** What the GST portal says of a GSTIN. The server keeps an answer for a week, and asks through the credentials of the company. */
export function useGstinLookup() {
  return useMutation({
    mutationFn: async (gstin: string): Promise<GstinDetails> => toGstinDetails(unwrapData<unknown>((await api.post('/accounting/gst-portal/gstin/lookup', { gstin })).data)),
  });
}
