import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { NotSentError } from '@/lib/errors';
import { clearPhotoTags, PHOTO_NOT_CLEARED } from '@/lib/photo-tags';
import { grKeys, productKeys } from '@/lib/query-keys';
import { supplierBillKeys } from '@/hooks/use-supplier-bills';

export type SupplierReturnStatus = 'DRAFT' | 'SUBMITTED' | 'ACKNOWLEDGED' | 'POSTED' | 'DONE' | 'CANCELLED';
export type ReturnReason = 'DAMAGED' | 'WRONG_ITEM' | 'EXPIRED' | 'EXCESS';

export type SupplierReturn = {
  id: string;
  returnNumber: string;
  returnDate: string;
  status: SupplierReturnStatus;
  totalValue: string | number;
  remarks: string | null;
  shopId: string;
  supplier: { id: string; supplierName: string; email?: string | null } | null;
  goodsReceipt: { id: string; grNumber: string } | null;
  images?: { id: string; publicUrl: string | null; originalFilename: string | null }[];
  items?: { id: string; quantity: string | number; reasonCode: ReturnReason; serialNumbers?: string[]; product: { id: string; productCode: string; description: string } | null }[];
};

export const srKeys = {
  all: ['supplier-returns'] as const,
  list: () => [...srKeys.all, 'list'] as const,
  detail: (id: string) => [...srKeys.all, 'detail', id] as const,
};

export function useSupplierReturns() {
  return useQuery({
    queryKey: srKeys.list(),
    queryFn: async () => {
      const rows = unwrapData<SupplierReturn[] | { data?: SupplierReturn[] }>((await api.get('/returns/supplier')).data);
      return Array.isArray(rows) ? rows : (rows.data ?? []);
    },
  });
}

export function useSupplierReturn(id: string) {
  return useQuery({
    queryKey: srKeys.detail(id),
    queryFn: async () => unwrapData<SupplierReturn>((await api.get(`/returns/supplier/${id}`)).data),
    enabled: !!id,
  });
}

export type SupplierReturnBody = {
  goodsReceiptId: string;
  returnDate?: string;
  supplierRef?: string;
  internalCcEmail?: string;
  remarks?: string;
  items: { goodsReceiptItemId: string; returnQty: number; reasonCode: ReturnReason; serialNumbers?: string[] }[];
};

/** Saves a draft return; the key makes a retry return the one it already made (A18). */
export function useCreateSupplierReturn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, body }: { key: string; body: SupplierReturnBody }) =>
      unwrapData<SupplierReturn>((await api.post('/returns/supplier', body, { headers: { 'x-idempotency-key': key } })).data),
    onSuccess: () => void qc.invalidateQueries({ queryKey: srKeys.all }),
  });
}

/** Submit (emails the supplier), resend the email, the supplier accepted (posts stock), post now, or cancel. */
export function useSupplierReturnAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, action }: { id: string; action: 'submit' | 'send' | 'acknowledge' | 'post' | 'cancel' }) =>
      unwrapData<SupplierReturn>((await api.post(`/returns/supplier/${id}/${action}`, undefined, action === 'send' ? { params: { resend: 'true' } } : undefined)).data),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: srKeys.all });
      void qc.invalidateQueries({ queryKey: productKeys.all });
      void qc.invalidateQueries({ queryKey: grKeys.all });
      void qc.invalidateQueries({ queryKey: supplierBillKeys.all });
    },
  });
}

/** Attaches a photo (PNG, JPEG or WebP, up to 5 MB) to a return. */
export function useAddReturnPhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, uri, name }: { id: string; uri: string; name: string }) => {
      const cleared = await clearPhotoTags(uri, name);
      if (!cleared) throw new NotSentError(PHOTO_NOT_CLEARED);
      const form = new FormData();
      form.append('file', { uri, ...cleared } as unknown as Blob);
      return (await api.post(`/returns/supplier/${id}/images`, form, { headers: { 'Content-Type': 'multipart/form-data' } })).data;
    },
    onSuccess: (_d, v) => void qc.invalidateQueries({ queryKey: srKeys.detail(v.id) }),
  });
}

export function useRemoveReturnPhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, imageId }: { id: string; imageId: string }) => api.delete(`/returns/supplier/${id}/images/${imageId}`),
    onSuccess: (_d, v) => void qc.invalidateQueries({ queryKey: srKeys.detail(v.id) }),
  });
}
