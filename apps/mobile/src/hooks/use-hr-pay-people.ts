import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import type { BankAccounts, EmployeePay, StructureLine } from '@/lib/hr/employee-pay-types';
import { hrKeys } from '@/lib/hr/hr-keys';
import { orPayrollOff } from '@/lib/hr/switched-off';

/**
 * What one person is paid and where it goes. A change of it is sent with useHrSender(PAY_CHANGES). A page that shows an answer asks
 * `isHiddenNow` of its error first (lib/hr/pay-hidden): after a refusal the last answer is still there.
 */

/** What is proposed also depends on the job, the birthday and the setup, so a page asks again whenever it comes to the front. */
const FRESH_FOR = 5_000;
const ofPerson = (employeeId: string, what: string) => `/payroll/employees/${encodeURIComponent(employeeId)}/${what}`;

/** `month`: the one from which on HR is asked, or ''. Only before the start. */
export const readEmployeePay = async (employeeId: string, month: string) => unwrapData<EmployeePay>((await api.get(ofPerson(employeeId, 'pay'), { params: month ? { month } : undefined })).data);
/** With the new payroll. Needs `payroll:read`. */
export const useEmployeePay = (employeeId: string, month: string) =>
  useQuery({ queryKey: hrKeys.payOf(employeeId, month), staleTime: FRESH_FOR, queryFn: () => readEmployeePay(employeeId, month) });

export const readPayLines = async (employeeId: string) => unwrapData<StructureLine[]>((await api.get(ofPerson(employeeId, 'structure'))).data);
/** In a company without the new payroll, and while that is switched off. */
export const usePayLines = (employeeId: string) => useQuery({ queryKey: hrKeys.payLinesOf(employeeId), staleTime: FRESH_FOR, queryFn: () => readPayLines(employeeId) });

/** Null without the new payroll: then the account is in the record of the person alone. Needs `payroll:read` and `employee:private`. */
export const useBankAccounts = (employeeId: string, enabled: boolean) =>
  useQuery({ queryKey: hrKeys.payAccounts(employeeId), enabled, staleTime: FRESH_FOR, queryFn: () => orPayrollOff(async () => unwrapData<BankAccounts>((await api.get(ofPerson(employeeId, 'bank-accounts'))).data)) });
