import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useSectionLinks } from '@/hooks/use-apps';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { unwrapData } from '@/lib/envelope';
import type { CancelReason, EwayLine, FixBody, TransportBody } from '@/lib/eway-bill';

export type EwayBillStatus = 'DRAFT' | 'GENERATED' | 'CANCELLED' | 'EXPIRED';

export type EwayBill = {
  id: string;
  ewayBillNumber: string;
  status: EwayBillStatus;
  shopId: string;
  invoiceId: string | null;
  deliveryNoteId: string | null;
  documentNumber: string;
  documentDate: string;
  documentType: string;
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
  invoice?: { invoiceNumber: string } | null;
  items?: (EwayLine & { id: string })[];
  /** Whether the shop's GSTIN generates e-way bills through the GST portal. */
  portal: { enabled: boolean; gstin: string | null; provider: string | null; testOnly: boolean; abilities?: string[] } | null;
};

export const ewayKeys = {
  all: ['eway-bills'] as const,
  list: () => [...ewayKeys.all, 'list'] as const,
  detail: (id: string) => [...ewayKeys.all, 'detail', id] as const,
};

export function useEwayBills() {
  return useQuery({
    queryKey: ewayKeys.list(),
    queryFn: async () => unwrapData<EwayBill[]>((await api.get('/eway-bills')).data),
  });
}

export function useEwayBill(id: string) {
  return useQuery({
    queryKey: ewayKeys.detail(id),
    queryFn: async () => unwrapData<EwayBill>((await api.get(`/eway-bills/${id}`)).data),
    enabled: !!id,
  });
}

/** A draft made from an invoice or a delivery note; the key makes a retry return the one it already made (A18). */
export function useCreateEwayBill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, from, body }: { key: string; from: { invoiceId: string } | { deliveryNoteId: string }; body: TransportBody }) => {
      const path = 'invoiceId' in from ? '/eway-bills/from-invoice' : '/eway-bills/from-delivery-note';
      return unwrapData<EwayBill>((await api.post(path, { ...from, ...body }, { headers: { 'x-idempotency-key': key } })).data);
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ewayKeys.all }),
  });
}

type EwayAction =
  | { kind: 'edit'; body: Omit<TransportBody, 'transportMode'> | FixBody }
  | { kind: 'portal-generate' }
  | { kind: 'record'; ewayBillNumber: string; validUpto?: string }
  | { kind: 'cancel'; reason: string }
  | { kind: 'portal-cancel'; reason: CancelReason; remark: string }
  | { kind: 'portal-vehicle'; body: Record<string, string> };

/** Every step on a bill. Cancelling needs the fingerprint again (the phone asks, then retries). */
export function useEwayBillAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, action }: { id: string; action: EwayAction }) => {
      const base = `/eway-bills/${id}`;
      const res =
        action.kind === 'edit'
          ? await api.patch(base, action.body)
          : action.kind === 'portal-generate'
            ? await api.post(`${base}/portal/generate`)
            : action.kind === 'record'
              ? await api.post(`${base}/generate`, { ewayBillNumber: action.ewayBillNumber, ...(action.validUpto ? { validUpto: action.validUpto } : {}) })
              : action.kind === 'cancel'
                ? await api.post(`${base}/cancel`, { reason: action.reason })
                : action.kind === 'portal-cancel'
                  ? await api.post(`${base}/portal/cancel`, { reason: action.reason, remark: action.remark })
                  : await api.patch(`${base}/portal/vehicle`, action.body);
      return unwrapData<EwayBill>(res.data);
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: ewayKeys.all }),
  });
}

/** Whether to offer making an e-way bill: the module is on for the shop and the role may make them (the server checks again). */
export function useCanMakeEwayBill(): boolean {
  const user = useAuthStore((s) => s.user);
  const on = useSectionLinks('inventory', 'sales').some((l) => l.id === 'eway-bills');
  const readOnly = useReadOnlyPlan();
  return !readOnly && on && (hasPermission(user, 'shop:write') || hasPermission(user, 'eway_bill:write'));
}
