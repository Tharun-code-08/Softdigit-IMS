import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useHrFiles } from '@/hooks/use-hr-files';
import { unwrapData } from '@/lib/envelope';
import { fetchHrFile } from '@/lib/hr/fetch-file';
import { hrKeys } from '@/lib/hr/hr-keys';
import { reportFile, REPORTS, type DaysReport, type ReportName } from '@/lib/hr/report-text';
import type { DayLine, JoinerLeaverLine, JoinersLeaversAbout, PersonLine, ReportAbout, ReportAnswer, ReportAsked, ReportFormat } from '@/lib/hr/report-types';
import { isSwitchedOff } from '@/lib/hr/switched-off';

/** The reports about a period, all at once. `isInFront`: nothing is asked behind another page, as the server works each one out anew. */

const FRESH_FOR = 5_000;

/** What the report is about stands beside its lines, in `meta`. */
async function readReport<Line, About>(report: ReportName, params: ReportAsked): Promise<ReportAnswer<Line, About>> {
  const answer = (await api.get(REPORTS[report].address, { params })).data as { meta: About };
  return { lines: unwrapData<Line[]>(answer), about: answer.meta };
}

const attendanceReport = <Line,>(report: Exclude<ReportName, 'joiners-and-leavers'>, asked: ReportAsked, isInFront: boolean) => ({
  queryKey: hrKeys.attendanceReport(report, asked),
  enabled: isInFront,
  staleTime: FRESH_FOR,
  queryFn: () => readReport<Line, ReportAbout>(report, asked),
});
/** A line for each person. */
export const useHrPeopleReport = (asked: ReportAsked, isInFront: boolean) => useQuery(attendanceReport<PersonLine>('attendance', asked, isInFront));
/** A line for each late or absent day. */
export const useHrDaysReport = (report: DaysReport, asked: ReportAsked, isInFront: boolean) => useQuery(attendanceReport<DayLine>(report, asked, isInFront));

/** Who joined and who left. Null while the company does not have it. */
export function useHrJoinersLeavers(asked: ReportAsked, isInFront: boolean) {
  return useQuery({
    queryKey: hrKeys.joinersLeavers(asked),
    enabled: isInFront,
    staleTime: FRESH_FOR,
    queryFn: async () => {
      try {
        return await readReport<JoinerLeaverLine, JoinersLeaversAbout>('joiners-and-leavers', asked);
      } catch (error) {
        if (isSwitchedOff(error)) return null;
        throw error;
      }
    },
  });
}

/** A report as a file of the server, handed to the phone's share sheet. `search`: only the people it finds, as on the page. */
export function useHrReportFile() {
  const qc = useQueryClient();
  const { making, share } = useHrFiles();
  return {
    exporting: making !== null,
    shareReport: async (report: ReportName, asked: ReportAsked, search: string, format: ReportFormat): Promise<void> => {
      await share({ id: report, needsPlan: true, failed: 'Could not export the report', make: () => fetchHrFile(reportFile(report, asked, search, format)) });
      // The line is written before the file is sent, so it can be there even when the answer got lost.
      if (report === 'joiners-and-leavers') void qc.invalidateQueries({ queryKey: hrKeys.histories });
    },
  };
}
