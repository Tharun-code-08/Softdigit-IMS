import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';

/** All days are YYYY-MM-DD and all times HH:MM, in the company's time zone. */

/** What happens with a check-in that is not at the shop, or without a location. */
export type CheckInRule = 'FLAG' | 'REFUSE';

export type HrShop = {
  id: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
  /** Metres. */
  radius: number;
  outside: CheckInRule;
  noLocation: CheckInRule;
  /** Null: no attendance in this shop. */
  attendanceFrom: string | null;
};
export type HrShopRules = Omit<HrShop, 'id' | 'name'>;

export type ShiftWarning = 'WORK_OVER_8_HOURS' | 'REST_TOO_SHORT' | 'SPAN_OVER_12_HOURS';
export type ShiftTimes = { starts: string; ends: string; restFrom: string | null; restTo: string | null; graceMinutes: number };
export type ShiftVersion = ShiftTimes & {
  id: string;
  /** Null: from any day, the first version. */
  validFrom: string | null;
  state: 'PAST' | 'CURRENT' | 'COMING';
  /** Ends the day after it starts. */
  overnight: boolean;
  /** Without the rest. */
  workMinutes: number;
  warnings: ShiftWarning[];
};
/** The versions stand newest first, and exactly one is CURRENT. */
export type Shift = { id: string; name: string; archived: boolean; versions: ShiftVersion[] };

export type HolidayKind = 'NATIONAL' | 'FESTIVAL';
export type Holiday = { id: string; date: string; name: string; kind: HolidayKind; allShops: boolean; shops: { id: string; name: string }[]; past: boolean };
export type HolidayInput = { date: string; name: string; kind: HolidayKind; allShops: boolean; shopIds: string[]; reason?: string };
export type HolidayYear = {
  year: number;
  /** How many paid holidays a year has. A hint, not a limit. */
  allowed: { national: number; festival: number };
  shops: { id: string; name: string; national: number; festival: number }[];
  holidays: Holiday[];
};

const keys = {
  all: ['hr-setup'] as const,
  available: ['hr-setup', 'available'] as const,
  shops: ['hr-setup', 'shops'] as const,
  shifts: ['hr-setup', 'shifts'] as const,
  holidays: (year: number) => ['hr-setup', 'holidays', year] as const,
};

/** Whether attendance is switched on for this company. No answer yet is not a no: pages wait, the menu shows nothing. */
export function useHrSetupAvailable(enabled: boolean) {
  return useQuery({
    queryKey: keys.available,
    queryFn: async () => (apiData(await api.get('/hr-setup/available')) as { available: boolean }).available,
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useHrShops() {
  return useQuery({ queryKey: keys.shops, queryFn: async () => apiData(await api.get('/hr-shops')) as HrShop[] });
}

export function useShifts() {
  return useQuery({ queryKey: keys.shifts, queryFn: async () => apiData(await api.get('/shifts')) as Shift[] });
}

export function useHolidays(year: number) {
  return useQuery({ queryKey: keys.holidays(year), queryFn: async () => apiData(await api.get('/hr-holidays', { params: { year } })) as HolidayYear });
}

/** Saves, then reads the lists, the roster made of them, and the history again. */
function useSetupMutation<Input, Result>(mutationFn: (input: Input) => Promise<Result>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.all });
      void qc.invalidateQueries({ queryKey: ['roster'] });
      // Shifts, holidays and the first day of attendance make the result of a day.
      void qc.invalidateQueries({ queryKey: ['attendance'] });
      // Leave is counted again: a holiday takes none.
      void qc.invalidateQueries({ queryKey: ['hr-leave'] });
      void qc.invalidateQueries({ queryKey: ['hr-history'] });
    },
  });
}

export const useSaveShopRules = () =>
  useSetupMutation(async ({ id, rules }: { id: string; rules: HrShopRules }) => apiData(await api.put(`/hr-shops/${id}`, rules)) as HrShop);

export const useAddShift = () =>
  useSetupMutation(async (input: ShiftTimes & { name: string }) => apiData(await api.post('/shifts', input)) as Shift);

export const useUpdateShift = () =>
  useSetupMutation(async ({ id, ...changes }: { id: string; name?: string; archived?: boolean }) => apiData(await api.patch(`/shifts/${id}`, changes)) as Shift);

export const useChangeShiftTimes = () =>
  useSetupMutation(async ({ id, ...times }: ShiftTimes & { id: string; validFrom: string }) => apiData(await api.post(`/shifts/${id}/versions`, times)) as Shift);

export const useTakeBackShiftChange = () =>
  useSetupMutation(async ({ id, versionId }: { id: string; versionId: string }) => apiData(await api.delete(`/shifts/${id}/versions/${versionId}`)) as Shift);

export const useSaveHoliday = () =>
  useSetupMutation(async ({ id, ...holiday }: HolidayInput & { id?: string }) =>
    apiData(id ? await api.patch(`/hr-holidays/${id}`, holiday) : await api.post('/hr-holidays', holiday)) as Holiday);

export const useRemoveHoliday = () =>
  useSetupMutation(async ({ id, reason }: { id: string; reason?: string }) => apiData(await api.post(`/hr-holidays/${id}/remove`, { reason })) as { ok: true });
