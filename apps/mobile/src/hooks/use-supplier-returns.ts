import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { useServerCan } from '@/hooks/use-server-can';
import { supplierBillKeys } from '@/hooks/use-supplier-bills';
import { unwrapData } from '@/lib/envelope';
import { NotSentError } from '@/lib/errors';
import { clearPhotoTags, PHOTO_NOT_CLEARED } from '@/lib/photo-tags';
import { dashboardKeys, grKeys, MONEY_FIGURES, poKeys, productKeys, reportKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';

export type SupplierReturnStatus = 'DRAFT' | 'SUBMITTED' | 'ACKNOWLEDGED' | 'POSTED' | 'DONE' | 'CANCELLED';
export type ReturnReason = 'DAMAGED' | 'WRONG_ITEM' | 'EXPIRED' | 'EXCESS';

export type SupplierReturn = {
  id: string;
  returnNumber: string;
  returnDate: string;
  status: SupplierReturnStatus;
  totalValue: string | number;
  remarks: string | null;
  supplierRef?: string | null;
  shopId: string;
  updatedAt?: string;
  shop?: { shopName: string } | null;
  supplier: { id: string; supplierName: string; email?: string | null } | null;
  goodsReceipt: { id: string; grNumber: string } | null;
  images?: { id: string; publicUrl: string | null; originalFilename: string | null }[];
  items?: { id: string; quantity: string | number; reasonCode: ReturnReason; serialNumbers?: string[]; product: { id: string; productCode: string; description: string } | null }[];
};

export const srKeys = {
  all: ['supplier-returns'] as const,
  lists: () => [...srKeys.all, 'list'] as const,
  list: (filters: Record<string, unknown>) => [...srKeys.lists(), filters] as const,
  detail: (id: string) => [...srKeys.all, 'detail', id] as const,
};

/** The list of supplier returns. An older server sends the newest 200 at once, and knows neither a search nor a shop in them. */
export function useSupplierReturnList({ shopId, search }: { shopId?: string; search?: string }) {
  const paged = useServerCan('document-search');
  const pagedParams = { shop_id: shopId, search };
  return usePagedList<SupplierReturn>({
    queryKey: [...srKeys.list(pagedParams), 'pages'],
    path: '/returns/supplier',
    pagedParams,
    paged,
    sizeParam: 'take',
    map: (raw) => raw as SupplierReturn,
    rowId: (one) => one.id,
  });
}

/** One return as it is now. */
export const readSupplierReturn = async (id: string): Promise<SupplierReturn> => unwrapData<SupplierReturn>((await api.get(`/returns/supplier/${id}`)).data);

export function useSupplierReturn(id: string) {
  return useQuery({ queryKey: srKeys.detail(id), queryFn: () => readSupplierReturn(id), enabled: !!id, subscribed: useInFront(srKeys.detail(id)) });
}

export type SupplierReturnBody = {
  goodsReceiptId: string;
  returnDate?: string;
  supplierRef?: string;
  internalCcEmail?: string;
  remarks?: string;
  items: { goodsReceiptItemId: string; returnQty: number; reasonCode: ReturnReason; serialNumbers?: string[] }[];
};

/** Saves a draft return; the key makes a retry return the one it already made. */
export const postSupplierReturnDraft = async (body: SupplierReturnBody, key: string): Promise<SupplierReturn> => unwrapData<SupplierReturn>((await api.post('/returns/supplier', body, { headers: idempotencyHeaders(key) })).data);

type Headers = Record<string, string>;
const step = (id: string, name: string, headers: Headers, params?: Record<string, string>) => api.post(`/returns/supplier/${id}/${name}`, undefined, { headers, params });
/** The steps on a return, for hooks/use-step. */
export const submitSupplierReturn = (id: string, headers: Headers) => step(id, 'submit', headers);
export const acknowledgeSupplierReturn = (id: string, headers: Headers) => step(id, 'acknowledge', headers);
export const postSupplierReturnNow = (id: string, headers: Headers) => step(id, 'post', headers);
export const cancelSupplierReturn = (id: string, headers: Headers) => step(id, 'cancel', headers);
/** Once more, also within the minute in which the server would take a second email for the first. */
export const emailSupplierReturnAgain = (id: string, headers: Headers) => step(id, 'send', headers, { resend: 'true' });

/** After a return was made or has changed: the lists, the stock, and what hangs on the receipt. The page of the return reads itself. */
export function useRefreshSupplierReturns(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    // What was sent back is still to come on its order.
    for (const queryKey of [srKeys.lists(), productKeys.all, grKeys.all, poKeys.all, supplierBillKeys.all, dashboardKeys.all, reportKeys.all, ...MONEY_FIGURES]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}

/** Attaches a photo (PNG, JPEG or WebP, up to 5 MB) to a return. */
export async function addReturnPhoto(id: string, uri: string, name: string): Promise<void> {
  const cleared = await clearPhotoTags(uri, name);
  if (!cleared) throw new NotSentError(PHOTO_NOT_CLEARED);
  const form = new FormData();
  form.append('file', { uri, ...cleared } as unknown as Blob);
  await api.post(`/returns/supplier/${id}/images`, form, { headers: { 'Content-Type': 'multipart/form-data' } });
}
export const removeReturnPhoto = (id: string, imageId: string) => api.delete(`/returns/supplier/${id}/images/${imageId}`);
