import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { usePagedList } from '@/hooks/use-paged-list';
import { billAgeingSums, toBillAgeingRow, type BillAgeingRow, type BillAgeingSums } from '@/lib/bill-ageing';
import { unwrapData } from '@/lib/envelope';
import type { DateRange } from '@/lib/periods';
import { readReport, type ReportPage } from '@/lib/report-page';
import { reportUrl, toAging, toBalanceSheet, toProfitAndLoss, type AgingSide } from '@/lib/report-rules';

/** The reports from the books; the server works every figure out. */
export const ageingKeys = {
  all: ['aging'] as const,
  books: (side: AgingSide) => [...ageingKeys.all, side] as const,
  bills: (shopId: string) => [...ageingKeys.all, 'bills', shopId] as const,
};

export function useAging(side: AgingSide) {
  return useQuery({
    queryKey: ageingKeys.books(side),
    queryFn: async () => toAging(unwrapData((await api.get('/accounting/reports/aging', { params: { side } })).data)),
  });
}

const readBills = readReport(billAgeingSums);
/** What customers owe by their unpaid bills, the most overdue first, while the books cannot say it. The sums stand in `first`. */
export function useBillAgeing(shopId: string) {
  return usePagedList<BillAgeingRow, ReportPage<BillAgeingRow, BillAgeingSums>>({
    queryKey: ageingKeys.bills(shopId),
    path: '/reports/customer-aging',
    params: { shop_id: shopId, sort_by: 'overdueAmount' },
    pageSize: 50,
    map: toBillAgeingRow,
    read: readBills,
    rowId: ({ customerId }) => customerId,
  });
}

export function useProfitAndLoss(range: DateRange | null) {
  return useQuery({
    queryKey: ['profit-and-loss', range?.from, range?.to],
    enabled: !!range,
    queryFn: async () => toProfitAndLoss(unwrapData((await api.get(reportUrl('profit-and-loss', range!))).data)),
  });
}

export function useBalanceSheet(range: DateRange | null) {
  return useQuery({
    queryKey: ['balance-sheet', range?.from, range?.to],
    enabled: !!range,
    queryFn: async () => toBalanceSheet(unwrapData((await api.get(reportUrl('balance-sheet', range!))).data)),
  });
}
