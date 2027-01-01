import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import type { BankSettings } from '@/lib/hr/bank-connection';
import type { BookAccounts } from '@/lib/hr/book-accounts';
import { hrKeys } from '@/lib/hr/hr-keys';
import type { LocalBodies } from '@/lib/hr/pay-places';
import type { PaySetup } from '@/lib/hr/pay-types';
import { orPayrollOff } from '@/lib/hr/switched-off';

/**
 * What stands on Pay setup beside the setup itself (`usePaySetup`, hooks/use-hr-payroll). The setup, its places, shops and accounts have one
 * version: any change of them goes with one useHrSender(PAY_SETUP_CHANGES), and nothing else is opened until all of it is read again.
 */

const FRESH_FOR = 5_000;

/** The setup as it is now, for "Reload" in a window. */
export const readPaySetup = async (): Promise<PaySetup> => unwrapData<PaySetup>((await api.get('/payroll/setup')).data);

/** The towns and villages that take professional tax, and the place of each shop. Needs `payroll:read` and the new payroll. */
export const usePayPlaces = () => useQuery({ queryKey: hrKeys.payPlaces, staleTime: FRESH_FOR, queryFn: async () => unwrapData<LocalBodies>((await api.get('/payroll/local-bodies')).data) });

/** The account in the books of each kind of line. Null while the new payroll is switched off. */
export const useBookAccounts = () => useQuery({ queryKey: hrKeys.payBookAccounts, staleTime: FRESH_FOR, queryFn: () => orPayrollOff(async () => unwrapData<BookAccounts>((await api.get('/payroll/setup/accounts')).data)) });

/** The bank from which salaries are paid. Only the Owner may ask. Null where the company does not have it. */
export const useBankSettings = (enabled: boolean) =>
  useQuery({
    queryKey: hrKeys.payBank,
    enabled,
    staleTime: FRESH_FOR,
    queryFn: () => orPayrollOff(async () => {
      const settings = unwrapData<BankSettings | null>((await api.get('/payroll/bank-connection')).data);
      return settings?.banks ? settings : null;
    }),
  });
