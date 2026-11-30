import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import type { DateRange } from '@/lib/periods';
import { reportUrl, toAging, toBalanceSheet, toProfitAndLoss, type AgingSide } from '@/lib/report-rules';

/** Accounting reports for the phone (mobile 2.2, N2); the server works every figure out. */
export function useAging(side: AgingSide) {
  return useQuery({
    queryKey: ['aging', side],
    queryFn: async () => toAging(unwrapData((await api.get('/accounting/reports/aging', { params: { side } })).data)),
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
