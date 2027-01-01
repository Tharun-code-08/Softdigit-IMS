import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { hrKeys } from '@/lib/hr/hr-keys';
import { payReportAddress } from '@/lib/hr/pay-report-text';
import type { Costs, PayReportAbout, PayReportAnswer, PayReportAsked, Register } from '@/lib/hr/pay-report-types';
import type { PayReport } from '@/lib/hr/pay-types';

/** The reports about pay, each for at most 12 months. `isInFront`: nothing is asked behind another page, as the server works each one out anew. */

const FRESH_FOR = 5_000;

/** Who is left out and whose pay is in it stands beside the report, in `meta`. */
const payReport = <Report,>(report: PayReport, asked: PayReportAsked, isInFront: boolean) => ({
  queryKey: hrKeys.payReport(report, asked),
  enabled: isInFront,
  staleTime: FRESH_FOR,
  queryFn: async (): Promise<PayReportAnswer<Report>> => {
    const answer = (await api.get(payReportAddress(report), { params: asked })).data as { meta: PayReportAbout };
    return { report: unwrapData<Report>(answer), inOwnersRun: answer.meta.inOwnersRun, holdsHidden: answer.meta.holdsHidden };
  },
});
/** A line for each payslip. */
export const useHrSalaryRegister = (asked: PayReportAsked, isInFront: boolean) => useQuery(payReport<Register>('salary-register', asked, isInFront));
/** A line for each shop. */
export const useHrCostByShop = (asked: PayReportAsked, isInFront: boolean) => useQuery(payReport<Costs>('cost-by-shop', asked, isInFront));
