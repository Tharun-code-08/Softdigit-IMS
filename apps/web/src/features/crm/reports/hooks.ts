import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { getApiErrorMessage, readApiErrorFromBlob } from '@/lib/api-error';
import { useCrmKey, useWrite } from '../hooks';
import type { CrmCalendar, Report, ReportInfo, ReportKey, ReportRecords } from '../types';

/** Days as `yyyy-mm-dd`, both ends included. Left out, the server takes this month so far. */
export type Period = { from?: string; to?: string };

const get = async <T,>(url: string, params?: object) => apiData<T>(await api.get(url, params ? { params } : undefined));

export function useReportList(enabled = true) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('reports'), queryFn: () => get<ReportInfo[]>('/crm/reports'), enabled });
}

export function useReport(report: ReportKey | undefined, period: Period = {}) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('report', report, period), queryFn: () => get<Report>(`/crm/reports/${report}`, period), enabled: report !== undefined,
    // Kept while other days are read, never under the title of another report.
    placeholderData: (before) => (before?.key === report ? before : undefined) });
}

/** The boxes this person chose, or null for the shop's dashboard. */
export function useMyDashboard() {
  const key = useCrmKey();
  return useQuery({ queryKey: key('my-dashboard'), queryFn: () => get<{ boxes: string[] | null }>('/crm/my-dashboard') });
}
export const useSetMyDashboard = () => useWrite(async (boxes: string[] | null) => apiData<{ boxes: string[] | null }>(await api.put('/crm/my-dashboard', { boxes })));

export type Behind = Period & { report: ReportKey; row: string; column: string; title: string };

export function useReportRecords(behind: Behind | null, page: number) {
  const key = useCrmKey();
  const params = behind ? { row: behind.row, column: behind.column, from: behind.from, to: behind.to, page } : undefined;
  return useQuery({ queryKey: key('report-records', behind?.report, params), queryFn: () => get<ReportRecords>(`/crm/reports/${behind!.report}/records`, params), enabled: behind !== null, placeholderData: keepPreviousData });
}

export function useCalendar(month: string) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('calendar', month), queryFn: () => get<CrmCalendar>('/crm/calendar', { month }), placeholderData: keepPreviousData });
}

/** Saves a report as the CSV file the server makes. Throws an Error with words for the person. */
export async function exportReport(report: ReportKey, period: Period): Promise<void> {
  let file: Blob;
  try {
    file = (await api.get(`/crm/reports/${report}/export`, { params: period, responseType: 'blob' })).data as Blob;
  } catch (error) {
    // The refusal arrives as a file too.
    const { data, status } = (error as { response?: { data?: unknown; status?: number } }).response ?? {};
    throw new Error(data instanceof Blob ? await readApiErrorFromBlob(data, status, 'Could not export the report') : getApiErrorMessage(error, 'Could not export the report'), { cause: error });
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = `${report}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
