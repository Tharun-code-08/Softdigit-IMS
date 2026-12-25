import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import type { Day, MonthDay, Person } from './use-attendance';

export type Report = 'attendance' | 'late' | 'absent';
export type ReportFormat = 'xlsx' | 'csv' | 'pdf';
/** At most this many days, the first and the last included. */
export const MOST_REPORT_DAYS = 92;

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
export type DayLine = Person & { day: MonthDay & Pick<Day, 'shift'> };
/** `people`: also those without a line. `notStarted`: left out, because attendance has not started for them in this period. */
export type ReportAbout = { to: string; people: number; notStarted: number };
export type ReportAsked = { from: string; to: string; shopId?: string };

const useReport = <Line>(report: Report, asked: ReportAsked) =>
  useQuery({
    // Under "attendance", so that a changed day reads it again.
    queryKey: ['attendance', 'report', report, asked.from, asked.to, asked.shopId ?? ''],
    queryFn: async () => {
      const res = await api.get(`/attendance/reports/${report}`, { params: asked });
      return { lines: apiData(res) as Line[], about: res.data.meta as ReportAbout };
    },
  });

/** A line for each person. */
export const useAttendanceReport = (asked: ReportAsked) => useReport<PersonLine>('attendance', asked);
/** A line for each late or absent day. */
export const useDaysReport = (report: Exclude<Report, 'attendance'>, asked: ReportAsked) => useReport<DayLine>(report, asked);

/** The server makes the file, and writes down who took it. */
export async function fetchReportFile(report: Report, asked: ReportAsked & { search?: string; format: ReportFormat }): Promise<Blob> {
  return (await api.post(`/attendance/reports/${report}/file`, asked, { responseType: 'blob' })).data as Blob;
}
