import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useHrFiles } from '@/hooks/use-hr-files';
import { unwrapData } from '@/lib/envelope';
import { fetchHrFile } from '@/lib/hr/fetch-file';
import { hrKeys } from '@/lib/hr/hr-keys';
import type { EmployeePayslips } from '@/lib/hr/pay-types';
import { allPayslipsName, payslipFileName } from '@/lib/hr/payslip-text';

/** Payslips of the new payroll that were given out. */

/** How often a page looks whether a PDF is there, while the server makes one. */
export const LOOK_AGAIN = 5_000;

/** Every payslip that one person was given, the newest month first. Needs `payroll:read` and the new payroll. */
export function useEmployeePayslips(employeeId: string, enabled = true) {
  return useQuery({
    queryKey: hrKeys.payslipsOf(employeeId),
    enabled,
    staleTime: LOOK_AGAIN,
    queryFn: async () => unwrapData<EmployeePayslips>((await api.get(`/payroll/employees/${encodeURIComponent(employeeId)}/payslips`)).data),
    refetchInterval: ({ state }) => (state.data?.payslips.some(({ versions: [newest] }) => newest?.file === 'MAKING' && !newest.takenBackAt) ? LOOK_AGAIN : false),
  });
}

/** `version`: left out, the newest. */
export type PayslipAsked = { payslipId: string; version?: number; month: string; employeeCode: string };
const pdfOf = ({ payslipId, version, ...about }: PayslipAsked, toSign: boolean) => () =>
  fetchHrFile({ path: `/payroll/payslips/${encodeURIComponent(payslipId)}/pdf`, params: { version, ...(toSign ? { signatures: 'true' } : {}) }, name: payslipFileName(about, toSign) });
const FAILED = 'Could not get the payslip';

/** The PDF of a payslip, and all of a run as one ZIP. Needs `employee:private` too (`takesFiles` of usePayRights). The server writes each one down. */
export function usePayslipFiles() {
  const queryClient = useQueryClient();
  const { making, share, open } = useHrFiles();
  /** Also after a refusal: the run may have been sent back meanwhile. */
  const readAgain = () => [hrKeys.payroll, hrKeys.histories].forEach((queryKey) => void queryClient.invalidateQueries({ queryKey }));
  return {
    /** Something is on its way: a second file would take the first away. */
    busy: making !== null,
    /** `toSign`: with lines to sign on. */
    sharePayslip: async (asked: PayslipAsked, toSign = false): Promise<void> => {
      await share({ id: asked.payslipId, failed: FAILED, make: pdfOf(asked, toSign) });
      readAgain();
    },
    openPayslip: async (asked: PayslipAsked): Promise<void> => {
      await open({ id: asked.payslipId, failed: FAILED, make: pdfOf(asked, false) });
      readAgain();
    },
    shareAll: async ({ runId, month }: { runId: string; month: string }): Promise<void> => {
      await share({ id: runId, failed: 'Could not get the payslips', make: () => fetchHrFile({ path: `/payroll/runs/${encodeURIComponent(runId)}/payslips/zip`, name: allPayslipsName(month) }) });
      readAgain();
    },
  };
}
