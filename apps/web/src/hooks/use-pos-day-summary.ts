import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import type { PosShift } from '@/hooks/use-pos-shifts';

/** B4c: a shop's day (`/pos/day-summary`). */

type Money = string | number;
export type GstSection = 'B2B' | 'B2CL' | 'B2CS' | 'EXP' | 'CDNR' | 'CDNUR' | 'NIL';
export type DaySummary = {
  shop: { id: string; shopName: string };
  gstin: string | null;
  date: string;
  sales: { invoices: number; total: Money; tax: Money; creditNotes: number; credited: Money; net: Money };
  gst: {
    sections: { section: GstSection; documents: number; taxable: Money; igst: Money; cgst: Money; sgst: Money; cess: Money }[];
    b2cs: { supplyType: 'INTRA' | 'INTER'; placeOfSupply: string | null; rate: Money; taxable: Money; igst: Money; cgst: Money; sgst: Money; cess: Money }[];
    warnings: string[];
  };
  takings: { byMethod: Record<string, number>; cash: Money; total: Money };
  shifts: PosShift[];
  /** `cashSales` and `cashExpenses` (cash expenses, and suppliers paid from the drawer) are missing from older servers. */
  closing: { id: string; status: string; openingCash: Money; cashSales?: Money; cashRefunds?: Money; cashExpenses?: Money; expectedCash: Money; actualCash: Money | null; variance: Money; varianceReason: string | null } | null;
};

export function usePosDaySummary(shopId?: string, date?: string) {
  const tenant = useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
  return useQuery({
    queryKey: ['pos-day-summary', tenant, shopId ?? 'mine', date ?? 'today'],
    queryFn: async () => apiData<DaySummary>(await api.get('/pos/day-summary', { params: { shopId: shopId || undefined, date: date || undefined } })),
    staleTime: 30_000,
  });
}
