import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { hrKeys } from '@/lib/hr/hr-keys';
import type { LeaveOn, LeaveType } from '@/lib/hr/leave-types';
import type { HrContact } from '@/lib/hr/company-settings';
import type { HrSetting } from '@/lib/hr/settings-types';
import type { HrShop, ShopRef } from '@/lib/hr/shop-types';
import type { SetupLine } from '@/lib/hr/setup-text';
import { isSwitchedOff } from '@/lib/hr/switched-off';

/** What the company has of HR: its shops, and the parts that are switched on. */

const NOW_AND_THEN = 5 * 60_000;

/**
 * The shops for every page of attendance, leave and the roster, with their rules. Refused to a company without attendance.
 * Not hooks/use-shops, which is refused to somebody who works only for HR.
 */
export function useHrShops(enabled = true) {
  return useQuery({
    queryKey: hrKeys.shops,
    enabled,
    staleTime: NOW_AND_THEN,
    queryFn: async () => unwrapData<HrShop[]>((await api.get('/hr-shops')).data),
  });
}

/** The active shops by name, for staff records and what is made of them. Every company with staff records has these. */
export function useEmployeeShops(enabled = true) {
  return useQuery({
    queryKey: hrKeys.employeeShops,
    enabled,
    staleTime: NOW_AND_THEN,
    queryFn: async () => unwrapData<{ id: string; shopName: string }[]>((await api.get('/employees/shops')).data).map(({ id, shopName }): ShopRef => ({ id, name: shopName })),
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

const settings = {
  queryKey: hrKeys.settings,
  staleTime: NOW_AND_THEN,
  queryFn: async (): Promise<HrSetting[]> => {
    try {
      return unwrapData<HrSetting[]>((await api.get('/hr-settings')).data);
    } catch (error) {
      if (isSwitchedOff(error)) return [];
      throw error;
    }
  },
};
const keysOf = (all: HrSetting[]): string[] => all.map(({ key }) => key);

/** The settings of HR with what they are now, what comes and what they were. None while the company does not have them. */
export const useHrSettings = (enabled = true) => useQuery({ ...settings, enabled });
/** The settings this company has: one that belongs to a part of HR is there only while that part is switched on. */
export const useHrSettingKeys = (enabled = true) => useQuery({ ...settings, enabled, select: keysOf });

/** Who can be named as the contact person for HR: the Owners, and who works for HR. Needs `employee:write`. */
export function useHrContacts() {
  return useQuery({ queryKey: hrKeys.contacts, queryFn: async () => unwrapData<HrContact[]>((await api.get('/hr-settings/contacts')).data) });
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
