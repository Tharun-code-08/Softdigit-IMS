import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import type { Person } from './use-attendance';
import type { ReportAsked } from './use-attendance-reports';
import type { EmploymentType, JobRef, LeavingKind } from './use-employee-job';

/** Somebody who joined or left, with the job of that day. Who did both has two lines. */
export type JoinerLeaverLine = Person & {
  step: 'JOINED' | 'LEFT';
  day: string;
  department: JobRef | null;
  employmentType: EmploymentType;
  /** Null for somebody who joined. */
  leaving: LeavingKind | null;
};
/**
 * People of the whole company with a day missing. `noJoiningDay`: they work here or left in the period, and the report
 * cannot show when they joined. `noLastDay`: they left, and it cannot show when.
 */
export type JoinersLeaversAbout = { to: string; noJoiningDay: number; noLastDay: number };

/** Needs `employee:write`, and the switch `hr-people`. */
export function useJoinersLeavers(asked: ReportAsked) {
  return useQuery({
    // Under "employees", so that a changed joining day or last day reads it again.
    queryKey: ['employees', 'joiners-and-leavers', asked.from, asked.to, asked.shopId ?? ''],
    queryFn: async () => {
      const res = await api.get('/payroll/reports/joiners-and-leavers', { params: asked });
      return { lines: apiData(res) as JoinerLeaverLine[], about: res.data.meta as JoinersLeaversAbout };
    },
  });
}
