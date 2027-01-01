import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { fileNameIn } from './use-payroll';

/** Payslips of the new payroll that were given out. */

/** The PDF. LATE: it was tried several times, and the server goes on trying. The last two say what has to be put right first. */
export type PayslipFile = 'READY' | 'MAKING' | 'LATE' | 'STORAGE_FULL' | 'NO_SUBSCRIPTION';
/** How a payslip of a run stands. `released`: null when it is not given out, or was taken back. `version`: 0 when it never was. */
export type PayslipRelease = { released: string | null; version: number; file: PayslipFile | null; opened: string | null };

export type PayslipVersion = {
  version: number;
  payslipId: string;
  releasedAt: string;
  releasedBy: string;
  /** When the person opened it first in the app. */
  openedAt: string | null;
  takenBackAt: string | null;
  file: PayslipFile;
};
export type EmployeePayslip = { month: string; runId: string; type: 'MONTHLY' | 'LEAVER' | 'EXTRA'; versions: PayslipVersion[] };
export type EmployeePayslips = { email: string | null; payslips: EmployeePayslip[] };

const PAYROLL = ['payroll'] as const;
/** How often a page looks whether a PDF is there. */
const LOOK_AGAIN = 5_000;

/** Needs `payroll:read` and the switch `hr-payroll`. */
export function useEmployeePayslips(employeeId: string) {
  return useQuery({
    queryKey: [...PAYROLL, 'payslips', employeeId],
    queryFn: async () => apiData(await api.get(`/payroll/employees/${employeeId}/payslips`)) as EmployeePayslips,
    refetchInterval: ({ state }) => (state.data?.payslips.some(({ versions: [newest] }) => newest.file === 'MAKING' && !newest.takenBackAt) ? LOOK_AGAIN : false),
  });
}

/** Loads the run again while a PDF of it is being made. */
export function useRunWhileMaking(runId: string, isMaking: boolean) {
  const client = useQueryClient();
  useEffect(() => {
    if (!isMaking) return;
    const timer = setInterval(() => void client.invalidateQueries({ queryKey: [...PAYROLL, 'runs', runId] }), LOOK_AGAIN);
    return () => clearInterval(timer);
  }, [client, runId, isMaking]);
}

/** Also after a refusal: the run may have been sent back meanwhile. */
function useAfter() {
  const client = useQueryClient();
  return () => Promise.all([PAYROLL, ['hr-history']].map((queryKey) => client.invalidateQueries({ queryKey })));
}

export function useReleasePayslips(runId: string) {
  const after = useAfter();
  return useMutation({
    mutationFn: async (employeeIds?: string[]) => apiData(await api.post(`/payroll/runs/${runId}/release`, employeeIds ? { employeeIds } : {})) as { released: number },
    onSettled: after,
  });
}

export function useEmailPayslip() {
  const after = useAfter();
  return useMutation({ mutationFn: ({ payslipId, to }: { payslipId: string; to: string }) => api.post(`/payroll/payslips/${payslipId}/email`, { to }), onSettled: after });
}

export type PayslipAsked = { payslipId: string; version?: number; signatures?: 'true' };
const readPdf = ({ payslipId, ...params }: PayslipAsked) => api.get(`/payroll/payslips/${payslipId}/pdf`, { params, responseType: 'blob' });
/** The file, with the name that the server gave it. It is never kept in the browser. Each time stands in the change history. */
export function useDownloadPayslip() {
  const after = useAfter();
  return useMutation({
    gcTime: 0,
    mutationFn: async (asked: PayslipAsked | { runId: string }) => {
      const { data, headers } = 'runId' in asked ? await api.get(`/payroll/runs/${asked.runId}/payslips/zip`, { responseType: 'blob' }) : await readPdf(asked);
      return { file: data as Blob, name: fileNameIn(headers) };
    },
    onSettled: after,
  });
}
