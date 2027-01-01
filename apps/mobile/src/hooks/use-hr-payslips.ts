import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useHrPayFile } from '@/hooks/use-hr-pay-file';
import { unwrapData } from '@/lib/envelope';
import type { HrFileAsked } from '@/lib/hr/fetch-file';
import { hrKeys } from '@/lib/hr/hr-keys';
import type { EmployeePayslips } from '@/lib/hr/pay-types';
import { payslipFileName } from '@/lib/hr/payslip-text';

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
const pdfOf = ({ payslipId, version, ...about }: PayslipAsked, toSign: boolean): HrFileAsked =>
  ({ path: `/payroll/payslips/${encodeURIComponent(payslipId)}/pdf`, params: { version, ...(toSign ? { signatures: 'true' } : {}) }, name: payslipFileName(about, toSign) });
const FAILED = 'Could not get the payslip';
/** Which version of which payslip, for what is said about its file. */
export const fileIdOf = ({ payslipId, version }: Pick<PayslipAsked, 'payslipId' | 'version'>) => `${payslipId} ${version ?? ''}`;

/** The PDF of a payslip, and all of a run as one ZIP. Needs `employee:private` too (`takesFiles` of usePayRights). The server writes each one down. */
export function usePayslipFiles() {
  const { busy, shareFile, openFile } = useHrPayFile();
  /** Why the last one is not where it was to go. `of`: `fileIdOf`, or the id of the run. */
  const [problem, setProblem] = useState<{ of: string; text: string } | null>(null);
  async function get(of: string, work: () => Promise<string | null>): Promise<void> {
    setProblem(null);
    const text = await work();
    if (text) setProblem({ of, text });
  }
  return {
    busy,
    problem,
    /** `toSign`: with lines to sign on. */
    sharePayslip: (asked: PayslipAsked, toSign = false) => get(fileIdOf(asked), () => shareFile({ asked: pdfOf(asked, toSign), failed: FAILED })),
    openPayslip: (asked: PayslipAsked) => get(fileIdOf(asked), () => openFile({ asked: pdfOf(asked, false), failed: FAILED })),
    /** `name`: of the file. */
    shareAll: ({ runId, name }: { runId: string; name: string }) => get(runId, () => shareFile({ asked: { path: `/payroll/runs/${encodeURIComponent(runId)}/payslips/zip`, name }, failed: 'Could not get the payslips' })),
  };
}
export type PayslipFiles = ReturnType<typeof usePayslipFiles>;
