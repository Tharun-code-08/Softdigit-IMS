import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopScope } from '@/hooks/use-shop-scope';
import { QUERY_STALE_TIME } from '@/lib/constants';
import { unwrapData } from '@/lib/envelope';
import { digitsOnly, ewayRequest, type CancelReason, type EwayLine, type FixBody, type KeptEwayBill, type TransportChange, type VehicleBody } from '@/lib/eway-bill';
import { inShop } from '@/lib/in-shop';
import { invoiceKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';
import { narrowedTo, shopKey } from '@/lib/working-shop';
import { useAuthStore, type ShopRow } from '@/store/authStore';
import { choiceOf, useWorkingShopStore } from '@/store/workingShopStore';

export type EwayBillStatus = 'DRAFT' | 'GENERATED' | 'CANCELLED' | 'EXPIRED';

export type EwayBill = {
  id: string;
  /** The portal's number. A draft has one of its own. */
  ewayBillNumber: string;
  status: EwayBillStatus;
  shopId: string;
  invoiceId: string | null;
  deliveryNoteId: string | null;
  documentNumber: string;
  documentDate: string;
  documentType: string;
  /** OUTWARD, or INWARD for goods that come in. */
  supplyType?: string;
  fromName: string;
  fromPlace: string | null;
  fromStateCode: string | null;
  fromGstin?: string | null;
  fromPincode?: string | null;
  toStateCode?: string | null;
  transportMode?: string | null;
  toName: string;
  toPlace: string | null;
  toPincode: string | null;
  transporterName: string | null;
  transporterGstin: string | null;
  vehicleNumber: string | null;
  distanceKm: number | null;
  totalValue: string | number;
  provider: string | null;
  validUpto: string | null;
  generatedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  updatedAt?: string;
  invoice?: { invoiceNumber: string } | null;
  items?: (EwayLine & { id: string })[];
  /** Whether the shop's GSTIN generates e-way bills through the GST portal. */
  portal: { enabled: boolean; gstin: string | null; provider: string | null; testOnly: boolean; abilities?: string[] } | null;
};

export const ewayKeys = {
  all: ['eway-bills'] as const,
  lists: () => [...ewayKeys.all, 'list'] as const,
  /** `shop`: the list takes none and hangs on that of the request. */
  list: (shop: string | null | undefined, filters: Record<string, unknown>) => [...ewayKeys.lists(), shop, filters] as const,
  detail: (id: string) => [...ewayKeys.all, 'detail', id] as const,
};

type Headers = Record<string, string>;

function useShopOfRequest() {
  const user = useAuthStore((state) => state.user);
  return { user, choice: useWorkingShopStore((state) => choiceOf(state, user)) };
}

/** The one shop whose e-way bills the list holds, for a page that has to say so. Null: all that this person may see, or there is only one. */
export function useEwayShop(): ShopRow | null {
  const { user, choice } = useShopOfRequest();
  const { shops } = useShopScope();
  return narrowedTo(user, choice, shops);
}

/** The list of e-way bills. An older server sends all of them at once, and knows no search there. */
export function useEwayBillList({ status, search }: { status?: EwayBillStatus; search?: string }) {
  const paged = useServerCan('document-search');
  const { user, choice } = useShopOfRequest();
  return usePagedList<EwayBill>({
    queryKey: [...ewayKeys.list(shopKey(user, choice), { status, ...(paged ? { search } : {}) }), 'pages'],
    path: '/eway-bills',
    params: { status },
    pagedParams: { search },
    paged,
    sizeParam: 'take',
    map: (raw) => raw as EwayBill,
    rowId: (bill) => bill.id,
    staleTime: QUERY_STALE_TIME.lists,
  });
}

/**
 * One e-way bill as it is now. `shopId`: its shop, or null where the page does not know it. The server looks for an e-way bill, and for what it is made
 * from, in the shop of the request: somebody who works in another one would not find it.
 */
export const readEwayBill = async (id: string, shopId: string | null): Promise<EwayBill> => unwrapData<EwayBill>((await api.get(`/eway-bills/${id}`, { headers: inShop(shopId) })).data);

export function useEwayBill(id: string, shopId: string | null) {
  return useQuery({
    queryKey: ewayKeys.detail(id),
    queryFn: () => readEwayBill(id, shopId),
    enabled: !!id,
    subscribed: useInFront(ewayKeys.detail(id)),
  });
}

/** A draft made from an invoice or a delivery note; the key makes a retry return the one it already made. One without a shop goes out as from the home shop. */
export async function postEwayBill(bill: KeptEwayBill, key: string): Promise<EwayBill> {
  const { path, sent } = ewayRequest(bill);
  return unwrapData<EwayBill>((await api.post(path, sent, { headers: { ...inShop(bill.shopId ?? null), ...idempotencyHeaders(key) } })).data);
}

type Which = Pick<EwayBill, 'id' | 'shopId'>;
const at = ({ id }: Which, step = '') => `/eway-bills/${id}${step}`;
const sentAs = ({ shopId }: Which, headers: Headers = {}) => ({ headers: { ...headers, ...inShop(shopId) } });

/** Changes a draft. */
export const patchEwayBill = (bill: Which, body: TransportChange | FixBody) => api.patch(at(bill), body, sentAs(bill));
/** The steps on an e-way bill, for hooks/use-step. */
export const generateEwayBill = (bill: Which, headers: Headers) => api.post(at(bill, '/portal/generate'), undefined, sentAs(bill, headers));
/** The number that somebody got on the portal's own page. What the draft still lacks goes first, as the server refuses the number without it. */
export async function recordEwayNumber(bill: Which, { number, validUpto, fixes }: { number: string; validUpto?: string; fixes: FixBody | null }, headers: Headers): Promise<unknown> {
  if (fixes) await patchEwayBill(bill, fixes);
  return api.post(at(bill, '/generate'), { ewayBillNumber: digitsOnly(number), ...(validUpto ? { validUpto } : {}) }, sentAs(bill, headers));
}
export const changeEwayVehicle = (bill: Which, body: VehicleBody, headers: Headers) => api.patch(at(bill, '/portal/vehicle'), body, sentAs(bill, headers));
/** A draft, or one whose number was typed. */
export const cancelEwayBill = (bill: Which, reason: string, headers: Headers) => api.post(at(bill, '/cancel'), { reason }, sentAs(bill, headers));
/** One that was generated through the portal is taken back there. */
export const cancelEwayOnPortal = (bill: Which, body: { reason: CancelReason; remark: string }, headers: Headers) => api.post(at(bill, '/portal/cancel'), body, sentAs(bill, headers));

/** After an e-way bill was made or has changed: the lists, and the bill and the delivery that name it. Its own page reads itself. */
export function useRefreshEwayBills(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [ewayKeys.lists(), invoiceKeys.details(), ['delivery-notes', 'detail']]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}
