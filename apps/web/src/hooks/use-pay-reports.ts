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
  gross: string; deductions: string; net: string;
  /** What the company paid on top. Null for a month of the older payroll, which keeps nothing of it. */
  company: string | null;
};
export type Register = {
  columns: { type: 'EARNING' | 'DEDUCTION'; name: string }[];
  rows: RegisterRow[];
  /** Payslips of the older payroll. */
  withoutCompanyPart: number;
  totals: Pick<RegisterRow, 'amounts' | 'gross' | 'deductions' | 'net' | 'company'>;
};
export type ShopCost = { shop: Shop; people: number; gross: string; /** Pay of earlier months that was too much. An older server leaves it out. */ takenBack?: string; pf: string | null; pension: string | null; insurance: string | null; esi: string | null; welfareFund: string | null; total: string };
/** `adminCharge`: null when it would tell the pay of somebody hidden, for one shop alone, and when only the older payroll paid these months. */
export type Costs = { rows: ShopCost[]; withoutCompanyPart: number; adminCharge: string | null; total: string };
/** `inOwnersRun`: people who are left out. Always 0 for the Owner. `holdsHidden`: only for the Owner, whether pay is in it that nobody else sees. An older server leaves it out. */
type About = { inOwnersRun: number; holdsHidden?: boolean };
type Answer<T> = { report: T } & About;

/** Under "payroll", so that a run that is approved or sent back reads it again. Needs `payroll:read` and the switch `hr-payroll`. */
const useReport = <T>(name: PayReport, asked: PayReportAsked) =>
  useQuery({
    queryKey: ['payroll', 'report', name, asked.from, asked.to, asked.shopId ?? ''],
    queryFn: async (): Promise<Answer<T>> => {
      const res = await api.get(`/payroll/reports/${name}`, { params: asked });
      const { inOwnersRun, holdsHidden } = res.data.meta as About;
      return { report: apiData(res) as T, inOwnersRun, holdsHidden };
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
