import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';

/** Reports about pay, from the approved payroll runs. Months are YYYY-MM. */

export type PayReport = 'salary-register' | 'cost-by-shop';
/** At most so many months, the first and the last included. */
export const MOST_PAY_MONTHS = 12;
export type PayReportAsked = { from: string; to: string; shopId?: string };
type Shop = { id: string; name: string } | null;

export type RegisterRow = {
  id: string; employeeId: string; name: string; employeeCode: string; month: string; type: 'MONTHLY' | 'LEAVER' | 'EXTRA'; shop: Shop;
  /** One for each column. Null: the payslip has no such line. */
  amounts: (string | null)[];
  gross: string; deductions: string; net: string; company: string;
};
export type Register = {
  columns: { type: 'EARNING' | 'DEDUCTION'; name: string }[];
  rows: RegisterRow[];
  totals: Pick<RegisterRow, 'amounts' | 'gross' | 'deductions' | 'net' | 'company'>;
};
export type ShopCost = { shop: Shop; people: number; gross: string; pf: string; pension: string; insurance: string; esi: string; total: string };
/** `adminCharge`: null when it would tell the pay of somebody hidden, and for one shop alone. */
export type Costs = { rows: ShopCost[]; adminCharge: string | null; total: string };
/** `inOwnersRun`: people who are left out. Always 0 for the Owner. */
type Answer<T> = { report: T; inOwnersRun: number };

/** Under "payroll", so that a run that is approved or sent back reads it again. Needs `payroll:read` and the switch `hr-payroll`. */
const useReport = <T>(name: PayReport, asked: PayReportAsked) =>
  useQuery({
    queryKey: ['payroll', 'report', name, asked.from, asked.to, asked.shopId ?? ''],
    queryFn: async (): Promise<Answer<T>> => {
      const res = await api.get(`/payroll/reports/${name}`, { params: asked });
      return { report: apiData(res) as T, inOwnersRun: (res.data.meta as { inOwnersRun: number }).inOwnersRun };
    },
  });
export const useSalaryRegister = (asked: PayReportAsked) => useReport<Register>('salary-register', asked);
export const useCostByShop = (asked: PayReportAsked) => useReport<Costs>('cost-by-shop', asked);

/** The server makes the file, and writes down who took it. */
export function usePayReportFile(name: PayReport) {
  const client = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: async (asked: PayReportAsked & { search?: string; format: 'xlsx' | 'csv' }) => (await api.post(`/payroll/reports/${name}/file`, asked, { responseType: 'blob' })).data as Blob,
    onSettled: () => client.invalidateQueries({ queryKey: ['hr-history'] }),
  });
}
