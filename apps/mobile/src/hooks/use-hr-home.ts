import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { describeError } from '@/lib/errors';
import type { HrHome, HrToday, NoHome } from '@/lib/hr/home-types';
import { hrKeys } from '@/lib/hr/hr-keys';
import { isSwitchedOff, orPayrollOff } from '@/lib/hr/switched-off';

/**
 * What HR and the Owner see first. `enabled` is true only while the page is in front: it stays under every other page of HR,
 * and would go on asking there.
 */

/** Never an old number: read again each time the page or the app comes to the front, and every minute there. */
const FRESH = { staleTime: 5_000, refetchInterval: 60_000 };

export function useHrHome(enabled: boolean) {
  return useQuery({
    queryKey: hrKeys.home,
    enabled,
    ...FRESH,
    queryFn: async (): Promise<HrHome | NoHome> => {
      try {
        return unwrapData<HrHome>((await api.get('/hr-home')).data);
      } catch (error) {
        if (isSwitchedOff(error)) return 'OFF';
        if (describeError(error).code === 'PEOPLE_READ_ONLY') return 'READ_ONLY';
        throw error;
      }
    },
  });
}

/** How many people are in, for everybody and by shop. Null when Home was switched off meanwhile. */
export function useHrToday(enabled: boolean) {
  return useQuery({
    queryKey: hrKeys.today,
    enabled,
    ...FRESH,
    queryFn: async () => {
      try {
        return unwrapData<HrToday>((await api.get('/hr-home/today')).data);
      } catch (error) {
        if (isSwitchedOff(error)) return null;
        throw error;
      }
    },
  });
}

/**
 * How many changes of pay and accounts wait for a yes. Only the Owner may ask. Null without the new payroll. No more than the number is
 * kept, as HR home stays below every other page: the pages of payroll have the changes themselves (`usePayChanges`, hooks/use-hr-payroll).
 */
export function useHrPayChanges(enabled: boolean) {
  return useQuery({
    queryKey: hrKeys.payChangesCount,
    enabled,
    ...FRESH,
    queryFn: () => orPayrollOff(async () => unwrapData<{ waiting: unknown[] }>((await api.get('/payroll/changes')).data).waiting.length),
  });
}
