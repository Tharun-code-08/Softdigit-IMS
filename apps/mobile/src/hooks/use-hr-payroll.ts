import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrSettings } from '@/hooks/use-hr-setup';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { unwrapData } from '@/lib/envelope';
import { MONTH } from '@/lib/hr/address';
import { companyToday } from '@/lib/hr/clock';
import type { Employee } from '@/lib/hr/employee-types';
import { hrKeys } from '@/lib/hr/hr-keys';
import { payRights, payRightsOf } from '@/lib/hr/pay-rights';
import { askedMonth, firstMonths } from '@/lib/hr/pay-setup-text';
import type { Covers, ListedRun, MoneyAccounts, PayChange, PayPart, PaySetup } from '@/lib/hr/pay-types';
import { withMonth } from '@/lib/hr/payroll-format';
import { orPayrollOff } from '@/lib/hr/switched-off';
import { useAuthStore } from '@/store/authStore';

/**
 * What more than one page of payroll asks for. What one part alone needs has a file of its own, use-hr-pay-*.ts. Every answer stands below
 * `hrKeys.payroll`, and a change is sent with useHrSender(PAYROLL_CHANGES) or PAY_CHANGES (lib/hr/hr-keys).
 */

/** What is proposed and what is missing also depends on people, jobs and shops, so a page asks again whenever it comes to the front. */
const FRESH_FOR = 5_000;

export const paySetupQuery = (month: string) => ({
  queryKey: hrKeys.paySetup(month),
  staleTime: FRESH_FOR,
  queryFn: () => orPayrollOff(async () => unwrapData<PaySetup>((await api.get('/payroll/setup', { params: month ? { month } : undefined })).data)),
});
/**
 * Null while the company does not have the new payroll, or it is switched off at the moment. `month`: what is missing for that one, before
 * the start. Needs `payroll:read`. HrPayrollGate (components/hr) asks for it and hands it on.
 */
export const usePaySetup = (month = '', enabled = true) => useQuery({ ...paySetupQuery(month), enabled });

/**
 * The payroll runs, the newest first. MONTHLY: those of HR, at most one a month. ALL: also leaver and extra runs, and for the Owner those
 * for the people whose pay is hidden.
 */
export function useHrRuns(kind: 'MONTHLY' | 'ALL', enabled = true) {
  return useQuery({
    queryKey: hrKeys.payRuns(kind),
    enabled,
    staleTime: FRESH_FOR,
    queryFn: async (): Promise<ListedRun[]> => unwrapData<Omit<ListedRun, 'month'>[]>((await api.get('/payroll/runs', { params: kind === 'ALL' ? { types: 'ALL' } : undefined })).data).map(withMonth),
  });
}

/** The earnings and deductions that pay can have, also those in the archive. */
export function usePayParts(enabled = true) {
  return useQuery({ queryKey: hrKeys.payParts, enabled, staleTime: FRESH_FOR, queryFn: async () => unwrapData<PayPart[]>((await api.get('/payroll/components')).data) });
}

/** Who is in PF and in ESI, and whose professional tax has to be decided. Only for a company with the new payroll. */
export function useCovers({ month, onlyOpen }: { month: string; onlyOpen: boolean }, enabled = true) {
  return useQuery({
    queryKey: hrKeys.payCovers({ month, onlyOpen }),
    enabled,
    staleTime: FRESH_FOR,
    queryFn: async () => unwrapData<Covers>((await api.get('/payroll/covers', { params: { ...(month ? { month } : {}), ...(onlyOpen ? { show: 'open' } : {}) } })).data),
  });
}

/** Every change of pay and accounts that waits in the company, the oldest first. Only the Owner may ask. Null without the new payroll. */
export function usePayChanges(enabled = true) {
  return useQuery({
    queryKey: hrKeys.payChanges,
    enabled,
    staleTime: FRESH_FOR,
    queryFn: () => orPayrollOff(async () => unwrapData<{ waiting: PayChange[] }>((await api.get('/payroll/changes')).data).waiting),
  });
}

/** Whether changes of pay and accounts wait for the Owner today. False while nobody can tell. */
export const useChangesWait = (enabled = true): boolean => useHrSettings(enabled).data?.find(({ key }) => key === 'PAYROLL_APPROVAL')?.now.value === 'OWNER_ALL';

/** The bank and cash accounts of the books. An approved run is paid while the new payroll is switched off too, so this asks all the same. Null on a server without them. */
export function useMoneyAccounts(enabled = true) {
  return useQuery({
    queryKey: hrKeys.payMoneyAccounts,
    enabled,
    staleTime: FRESH_FOR,
    queryFn: () => orPayrollOff(async () => unwrapData<MoneyAccounts>((await api.get('/payroll/money-accounts')).data)),
  });
}

/** What whoever is signed in may see and do in payroll. `isOwn`: their own record, by its id. `of`: about the pay of one person. */
export function usePayRights() {
  const rights = useHrRights();
  const user = useAuthStore((s) => s.user);
  const readOnly = useReadOnlyPlan();
  return { ...payRights(rights, user, readOnly), isOwn: rights.isOwnRecord, of: (employee: Employee) => payRightsOf(employee, rights, user, readOnly) };
}

/** The month in the address that the pages of the new payroll are about before its start (`askedMonth`, lib/hr/pay-setup-text), with the months to choose from. */
export function useAskedMonth(firstMonth: string | null) {
  const [months] = useState(() => firstMonths(companyToday()));
  const { asked, change } = useHrAddress({ month: MONTH });
  return { months, asked: askedMonth(asked.month, firstMonth, months), setMonth: (month: string) => change({ month }) };
}
