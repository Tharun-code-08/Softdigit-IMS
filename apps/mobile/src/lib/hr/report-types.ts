import type { Day, MonthDay, Person } from '@/lib/hr/attendance-types';
import type { ShopRef } from '@/lib/hr/shop-types';

/** The reports of HR as the server sends them (the website's hooks/use-attendance-reports and use-joiners-leavers). */

/** Days, 0.5 for each half, except where it says something else. */
export type PersonLine = Person & {
  present: number; absent: number; leave: number; unpaidLeave: number; off: number; holiday: number;
  /** Days that have come and have no result yet. */
  open: number;
  late: number; lateMinutes: number; workedMinutes: number;
  /** Days that were closed automatically. */
  closed: number;
  waiting: number;
};
/** A day on which somebody was late or absent. */
export type DayLine = Person & { day: MonthDay & Pick<Day, 'shift'> };
/** `people`: also those without a line. `notStarted`: left out, because attendance has not started for them in this period. */
export type ReportAbout = { to: string; people: number; notStarted: number };

/** Somebody who joined or left, with the job of that day. Who did both has two lines. */
export type JoinerLeaverLine = Person & {
  step: 'JOINED' | 'LEFT';
  day: string;
  department: ShopRef | null;
  employmentType: string;
  /** Null for somebody who joined. */
  leaving: string | null;
};
/** People of the whole company with a day missing. `noJoiningDay`: they work here or left in the period. `noLastDay`: they left. */
export type JoinersLeaversAbout = { to: string; noJoiningDay: number; noLastDay: number };

/** `shopId`: left out for every shop. */
export type ReportAsked = { from: string; to: string; shopId?: string };
export type ReportAnswer<Line, About> = { lines: Line[]; about: About };
export type ReportFormat = 'xlsx' | 'csv' | 'pdf';
