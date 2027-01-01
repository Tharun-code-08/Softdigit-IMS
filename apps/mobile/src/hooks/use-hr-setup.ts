import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { hrKeys } from '@/lib/hr/hr-keys';
import type { LeaveOn, LeaveType } from '@/lib/hr/leave-types';
import type { SetupLine } from '@/lib/hr/setup-text';
import { isSwitchedOff } from '@/lib/hr/switched-off';

/** What the company has of HR: its shops, and the parts that are switched on. */

const NOW_AND_THEN = 5 * 60_000;

/** The shops as HR knows them. Not hooks/use-shops, which is refused to somebody who works only for HR. */
export function useHrShops(enabled = true) {
  return useQuery({
    queryKey: hrKeys.shops,
    enabled,
    staleTime: NOW_AND_THEN,
    queryFn: async () => unwrapData<{ id: string; name: string }[]>((await api.get('/hr-shops')).data).map(({ id, name }) => ({ id, name })),
  });
}

/** Whether leave is switched on, since when it is kept here, and the month with which the leave year starts. */
export function useHrLeaveOn(enabled = true) {
  return useQuery({
    queryKey: hrKeys.available('leave'),
    enabled,
    staleTime: NOW_AND_THEN,
    queryFn: async (): Promise<LeaveOn> => {
      try {
        const { available, from, yearStart } = unwrapData<LeaveOn>((await api.get('/hr-leave/available')).data);
        return { available, from, yearStart };
      } catch (error) {
        if (isSwitchedOff(error)) return { available: false, from: null, yearStart: 1 };
        throw error;
      }
    },
  });
}

/** The leave types, also those in the archive. */
export function useHrLeaveTypes() {
  return useQuery({
    queryKey: hrKeys.leaveTypes,
    queryFn: async () => unwrapData<LeaveType[]>((await api.get('/hr-leave/types')).data),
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

/**
 * What HR has entered and what is missing. Null while the company does not have it. People come back from the page where they
 * entered something, so it is read again each time the list comes to the front.
 */
export function useHrSetupList() {
  return useQuery({
    queryKey: hrKeys.setupList,
    staleTime: 0,
    queryFn: async () => {
      try {
        return unwrapData<SetupLine[]>((await api.get('/hr-setup-list')).data);
      } catch (error) {
        if (isSwitchedOff(error)) return null;
        throw error;
      }
    },
  });
}
