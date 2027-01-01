import type { ShopRef } from '@/lib/hr/shop-types';

/** Who works when, with the shifts and the holidays, as the server sends it (the website's hooks/use-roster and use-hr-setup). Days are YYYY-MM-DD and times HH:MM, in the company's time zone. */

export type RosterShift = { id: string; name: string; starts: string; ends: string };
export type RosterDay = {
  date: string;
  kind: 'NOT_WORKING' | 'SHIFT' | 'OFF' | 'HOLIDAY' | 'NO_SHIFT';
  /** Only for SHIFT. */
  shift: RosterShift | null;
  /** Its name, for HOLIDAY and for a SHIFT on a holiday. */
  holiday: string | null;
  /** Set for this day alone, in place of what the usual shift gives. */
  changed: boolean;
};
export type UsualShift = {
  id: string;
  from: string;
  /** With the times that hold today, or on `from` when that is later. */
  shift: RosterShift;
  /** 0 (Sunday) to 6 (Saturday). */
  weeklyOffs: number[];
};
export type RosterRow = {
  employeeId: string;
  name: string;
  employeeCode: string;
  designation: string | null;
  shop: ShopRef | null;
  /** The one that holds today. */
  usual: UsualShift | null;
  /** Later ones, soonest first. */
  coming: UsualShift[];
  days: RosterDay[];
};
/** `left`: nothing was changed for them, because they do not work here then. */
export type RosterSaved = { people: number; left: { employeeId: string; name: string }[] };
export type DayChange = 'SHIFT' | 'OFF' | 'USUAL';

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
export type Holiday = { id: string; date: string; name: string; kind: HolidayKind; allShops: boolean; shops: ShopRef[]; past: boolean };
export type HolidayYear = {
  year: number;
  /** How many paid holidays a year has. A hint, not a limit. */
  allowed: { national: number; festival: number };
  shops: (ShopRef & { national: number; festival: number })[];
  holidays: Holiday[];
};
