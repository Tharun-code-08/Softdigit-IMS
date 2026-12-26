import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import type { DayRef, ResultLine } from './use-attendance';

/** Extra time that HR confirms, and what somebody chose after work on a paid holiday. Days are YYYY-MM-DD. */

export type ExtraPart = 'DAY' | 'WEEK';
export type ExtraWarning = 'DAY_TOO_LONG' | 'WEEK_TOO_LONG' | 'UNDER_18';

export type ExtraTime = {
  /** For WEEK the Saturday it ends on. */
  date: string;
  part: ExtraPart;
  /** Minutes, always more than 0. */
  found: number;
  /** Null too when it was confirmed for another number of minutes than there are now. */
  confirmed: { minutes: number; reason: string | null; by: string | null; at: string } | null;
  /** Neither this nor `confirmed`: nobody confirmed it while the day could be changed. */
  waits: boolean;
  /** All that was worked in the week of the day, up to today. */
  weekMinutes: number;
  warnings: ExtraWarning[];
};

export type HolidayChoice = 'DOUBLE_PAY' | 'OTHER_DAY';
export type MadeBy = 'PERSON' | 'NONE_MADE';
export type HolidayWork = {
  date: string;
  /** Null when it is no holiday any more, and a choice still stands. */
  holiday: string | null;
  workedMinutes: number;
  /** Something is chosen for this work. When false, nobody has to choose again once a choice is taken back. */
  counts: boolean;
  choice: { id: string; choice: HolidayChoice; otherDay: string | null; madeBy: MadeBy; by: string | null; at: string } | null;
  /** Why a choice waits again. NO_WORK: nobody worked on a holiday any more. OTHER_DAY: that day was worked, or is no day off in exchange any more. */
  problem: 'NO_WORK' | 'OTHER_DAY' | null;
  waits: boolean;
  /** The days that can be given off now. Empty while a choice stands. */
  otherDays: string[];
};

/** Both for one day of one person. `canDecide` is false for the own record too. */
export type DayExtra = {
  canDecide: boolean;
  /** The legal group of the person has no extra time. */
  exempt: boolean;
  week: { from: string; to: string; workedMinutes: number };
  times: ExtraTime[];
  holidayWork: HolidayWork | null;
};

/** One line for each that was sent, in the same order: done, or why not. */
export type ExtraResult = ResultLine & { part: ExtraPart | null };
export type ExtraResults = { done: number; results: ExtraResult[] };

/** `found` is what was on screen. The reason is needed for less than that. */
export type ConfirmExtraItem = DayRef & { part: ExtraPart; found: number; minutes: number; reason?: string };
/** `undecided`: nobody had confirmed it on screen. What somebody has confirmed by now is then refused, not changed. */
export type ConfirmExtraInput = { items: ConfirmExtraItem[]; undecided: boolean };
export type HolidayWorkItem = DayRef & { choice: HolidayChoice; otherDay?: string; madeBy: MadeBy };

/** Reads the days, the roster and the history again, also after a refusal: then somebody else has often been first. */
function useExtraMutation<Input, Result>(mutationFn: (input: Input) => Promise<Result>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () => {
      // A day that is worked again counts as leave again.
      for (const key of ['attendance', 'roster', 'hr-leave', 'hr-history']) void qc.invalidateQueries({ queryKey: [key] });
    },
  });
}

export const useConfirmExtra = () =>
  useExtraMutation(async (input: ConfirmExtraInput) => apiData(await api.post('/hr-extra/confirm', input)) as ExtraResults);

export const useSetHolidayWork = () =>
  useExtraMutation(async (items: HolidayWorkItem[]) => apiData(await api.post('/hr-extra/holiday-work', { items })) as ExtraResults);

/** `keepDayOff`: the other day stays a day off in the roster. */
export const useTakeBackHolidayWork = () =>
  useExtraMutation(async ({ id, keepDayOff }: { id: string; keepDayOff: boolean }) =>
    apiData(await api.delete(`/hr-extra/holiday-work/${id}`, { params: { keepDayOff: keepDayOff || undefined } })) as { ok: true });
