import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { describeError } from '@/lib/errors';
import { hrKeys } from '@/lib/hr/hr-keys';
import type { LeaveOn } from '@/lib/hr/leave-types';

/** What the company has of HR: its shops, and the parts that are switched on. */

const NOW_AND_THEN = 5 * 60_000;
const isSwitchedOff = (error: unknown) => describeError(error).code === 'NOT_SWITCHED_ON';

/** The shops as HR knows them. Not hooks/use-shops, which is refused to somebody who works only for HR. */
export function useHrShops(enabled = true) {
  return useQuery({
    queryKey: hrKeys.shops,
    enabled,
    staleTime: NOW_AND_THEN,
    queryFn: async () => unwrapData<{ id: string; name: string }[]>((await api.get('/hr-shops')).data).map(({ id, name }) => ({ id, name })),
  });
}

/** Whether leave is switched on, and the month with which the leave year starts. */
export function useHrLeaveOn(enabled = true) {
  return useQuery({
    queryKey: hrKeys.available('leave'),
    enabled,
    staleTime: NOW_AND_THEN,
    queryFn: async (): Promise<LeaveOn> => {
      try {
        const { available, yearStart } = unwrapData<LeaveOn>((await api.get('/hr-leave/available')).data);
        return { available, yearStart };
      } catch (error) {
        if (isSwitchedOff(error)) return { available: false, yearStart: 1 };
        throw error;
      }
    },
  });
}

/** The settings this company has: one that belongs to a part of HR is there only while that part is switched on. */
export function useHrSettingKeys(enabled = true) {
  return useQuery({
    queryKey: hrKeys.settings,
    enabled,
    staleTime: NOW_AND_THEN,
    queryFn: async () => {
      try {
        return unwrapData<{ key: string }[]>((await api.get('/hr-settings')).data).map(({ key }) => key);
      } catch (error) {
        if (isSwitchedOff(error)) return [];
        throw error;
      }
    },
  });
}
