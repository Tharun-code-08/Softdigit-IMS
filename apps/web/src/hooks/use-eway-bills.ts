import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';

/** GST e-way bills backed by the `/eway-bills` API. */

export type EwayBillStatus = 'DRAFT' | 'GENERATED' | 'CANCELLED' | 'EXPIRED';
export type EwaySupplyType = 'OUTWARD' | 'INWARD';
export type EwayTransportMode = 'ROAD' | 'RAIL' | 'AIR' | 'SHIP';

export type EwayBill = {
  id: string;
  ewayBillNumber: string;
  shopId: string;
  invoiceId?: string | null;
  status: EwayBillStatus;
  supplyType: EwaySupplyType;
  documentType: string;
  documentNumber: string;
  documentDate: string;
  fromGstin?: string | null;
  fromName: string;
  fromAddress?: string | null;
  toGstin?: string | null;
  toName: string;
  toAddress?: string | null;
  toAddress1?: string | null;
  toPlace?: string | null;
  toPincode?: string | null;
  /** 99 (other countries) on an export, whose goods go to the port in `actualToStateCode`. */
  toStateCode?: string | null;
  actualToStateCode?: string | null;
  /** SUPPLY, EXPORT and so on (the portal's sub supply type). */
  subType?: string | null;
  transactionType?: string | null;
  transporterName?: string | null;
  transportMode: EwayTransportMode;
  vehicleNumber?: string | null;
  distanceKm?: number | null;
  taxableValue: string;
  cgstValue: string;
  sgstValue: string;
  igstValue: string;
  cessValue: string;
  totalValue: string;
  validUpto?: string | null;
  generatedAt?: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  remarks?: string | null;
  createdAt: string;
  invoice?: { invoiceNumber: string } | null;
  /** The GST portal provider it was generated through (MOCK: a test bill); null when its number was typed in. */
  provider?: string | null;
  /** Whether its shop's GSTIN generates e-way bills through the GST portal. */
  portal?: EwayPortalStatus | null;
};

export type EwayPortalStatus = { enabled: boolean; gstin: string | null; provider: string | null; testOnly: boolean };

/** The e-way bill system's reasons for cancelling a bill, and for changing its vehicle. */
export const EWB_CANCEL_REASONS = [
  { value: 'DATA_ENTRY_MISTAKE', label: 'Data entry mistake' },
  { value: 'DUPLICATE', label: 'Duplicate' },
  { value: 'ORDER_CANCELLED', label: 'Order cancelled' },
  { value: 'OTHERS', label: 'Other' },
] as const;
export type EwbCancelReason = (typeof EWB_CANCEL_REASONS)[number]['value'];
export const EWB_VEHICLE_REASONS = [
  { value: 'BREAKDOWN', label: 'Breakdown' },
  { value: 'TRANSHIPMENT', label: 'Transhipment' },
  { value: 'FIRST_TIME', label: 'First time (Part B)' },
  { value: 'OTHERS', label: 'Other' },
] as const;
export type EwbVehicleReason = (typeof EWB_VEHICLE_REASONS)[number]['value'];

export const EWB_EXTENSION_REASONS = [
  { value: 'NATURAL_CALAMITY', label: 'Natural calamity' },
  { value: 'LAW_AND_ORDER', label: 'Law and order' },
  { value: 'TRANSHIPMENT', label: 'Transhipment' },
  { value: 'ACCIDENT', label: 'Accident' },
  { value: 'OTHERS', label: 'Other' },
] as const;
export type EwbExtensionReason = (typeof EWB_EXTENSION_REASONS)[number]['value'];

/** The portal extends an e-way bill's validity from 8 hours before to 8 hours after it expires. */
export const canExtendOnPortal = (bill: Pick<EwayBill, 'status' | 'provider' | 'validUpto'>, now = Date.now()) => {
  if (bill.status !== 'GENERATED' || !bill.provider || !bill.validUpto) return false;
  const expiry = new Date(bill.validUpto).getTime();
  return now >= expiry - 8 * 60 * 60 * 1000 && now <= expiry + 8 * 60 * 60 * 1000;
};

/** The portal cancels an e-way bill within 24 hours of its generation. */
export const canCancelOnPortal = (bill: Pick<EwayBill, 'status' | 'provider' | 'generatedAt'>, now = Date.now()) =>
  bill.status === 'GENERATED' && Boolean(bill.provider) && Boolean(bill.generatedAt) && now - new Date(bill.generatedAt!).getTime() <= 24 * 60 * 60 * 1000;

export type EwayBillStats = { draft: number; generated: number; cancelled: number; expired: number };

export type CreateEwayBillPayload = {
  shopId?: string;
  invoiceId?: string;
  supplyType?: EwaySupplyType;
  documentType?: string;
  documentNumber: string;
  documentDate: string;
  fromGstin?: string;
  fromName: string;
  fromAddress1?: string;
  fromPlace?: string;
  fromPincode?: string;
  fromStateCode?: string;
  toGstin?: string;
  toName: string;
  toAddress1?: string;
  toPlace?: string;
  toPincode?: string;
  toStateCode?: string;
  transporterName?: string;
  transportMode?: EwayTransportMode;
  vehicleNumber?: string;
  distanceKm?: number;
  taxableValue?: number;
  igstValue?: number;
  totalValue?: number;
  remarks?: string;
  items?: Array<{
    productName: string;
    hsnCode: string;
    quantity: number;
    unit: string;
    taxableAmount: number;
    gstRate: number;
    cgst?: number;
    sgst?: number;
    igst?: number;
    total: number;
  }>;
};

const keys = {
  all: ['eway-bills'] as const,
  list: (status?: EwayBillStatus) => [...keys.all, 'list', status ?? 'ALL'] as const,
  stats: () => [...keys.all, 'stats'] as const,
};

export function useEwayBills(status?: EwayBillStatus) {
  return useQuery({
    queryKey: keys.list(status),
    queryFn: async () => {
      const res = await api.get('/eway-bills', { params: { status } });
      return (res.data.data ?? []) as EwayBill[];
    },
  });
}

export function useEwayBillStats() {
  return useQuery({
    queryKey: keys.stats(),
    queryFn: async () => {
      const res = await api.get('/eway-bills/stats/summary');
      return apiData(res) as EwayBillStats;
    },
  });
}

/** Where a shop's goods leave from (go-live gate 2): prefills the hand-made form's sender. */
export type DispatchFrom = { shopId: string; fromGstin: string | null; fromStateCode: string | null; fromName: string; fromAddress1: string | null; fromPlace: string | null; fromPincode: string | null };

export function useDispatchFrom(shopId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [...keys.all, 'dispatch-from', shopId ?? 'mine'],
    queryFn: async () => {
      const res = await api.get('/eway-bills/dispatch-from', { params: shopId ? { shopId } : {} });
      return apiData(res) as DispatchFrom;
    },
    enabled,
    retry: false,
    staleTime: 5 * 60_000,
  });
}

export function useCreateEwayBill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateEwayBillPayload) => {
      const res = await api.post('/eway-bills', payload);
      return res.data.data as EwayBill;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useCreateEwayBillFromInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      invoiceId: string;
      transportMode?: EwayTransportMode;
      transporterName?: string;
      vehicleNumber?: string;
      distanceKm?: number;
      /** Exports (slice 9.3b): the port of export the goods go to. */
      portAddress?: string;
      portPlace?: string;
      portPincode?: string;
      portStateCode?: string;
    }) => {
      const res = await api.post('/eway-bills/from-invoice', payload);
      return res.data.data as EwayBill;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useGenerateEwayBill() {
  const qc = useQueryClient();
  return useMutation({
    /** Records the EWB number issued by ewaybillgst.gov.in for a draft. */
    mutationFn: async ({
      id,
      ewayBillNumber,
      validUpto,
    }: {
      id: string;
      ewayBillNumber: string;
      validUpto?: string;
    }) => {
      const res = await api.post(`/eway-bills/${id}/generate`, { ewayBillNumber, validUpto });
      return res.data.data as EwayBill;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useCancelEwayBill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const res = await api.post(`/eway-bills/${id}/cancel`, { reason });
      return res.data.data as EwayBill;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

/** Generates a draft on the GST portal through its shop GSTIN's provider. */
export function useGenerateEwayBillOnPortal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await api.post(`/eway-bills/${id}/portal/generate`, {});
      return res.data.data as EwayBill;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

/** Cancels a bill generated through the GST portal, there. */
export function useCancelEwayBillOnPortal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason, remark }: { id: string; reason: EwbCancelReason; remark: string }) => {
      const res = await api.post(`/eway-bills/${id}/portal/cancel`, { reason, remark });
      return res.data.data as EwayBill;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

/** Changes the vehicle (Part B) of a bill generated through the GST portal. */
export function useUpdateEwayBillVehicle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...input }: { id: string; vehicleNumber: string; fromPlace: string; fromStateCode: string; reason: EwbVehicleReason; remark: string }) => {
      const res = await api.patch(`/eway-bills/${id}/portal/vehicle`, input);
      return res.data.data as EwayBill;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

/** Extends the validity of a bill generated through the GST portal (within 8 hours of its expiry). */
export function useExtendEwayBill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      ...input
    }: {
      id: string;
      remainingDistance: number;
      fromPlace: string;
      fromStateCode: string;
      fromPincode: string;
      reason: EwbExtensionReason;
      remark: string;
      consignmentStatus: 'IN_MOVEMENT' | 'IN_TRANSIT';
      transitType?: 'ROAD' | 'WAREHOUSE' | 'OTHERS';
      vehicleNumber?: string;
    }) => {
      const res = await api.post(`/eway-bills/${id}/portal/extend`, input);
      return res.data.data as EwayBill;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

/** Hands a bill generated through the GST portal to another transporter. */
export function useUpdateEwayTransporter() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...input }: { id: string; transporterId: string; transporterName?: string }) => {
      const res = await api.patch(`/eway-bills/${id}/portal/transporter`, input);
      return res.data.data as EwayBill;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}
