import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { fetchReportFile, type ReportAsked, type ReportFormat } from '@/hooks/use-attendance-reports';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { checkExportAllowed } from '@/lib/export-gate';
import { REPORTS, type ReportName } from './report-text';

/** Saves a report as a file, with the people the page shows. */
export function useReportFile() {
  const [exporting, setExporting] = useState(false);
  const queryClient = useQueryClient();
  async function save(report: ReportName, asked: ReportAsked & { search?: string }, format: ReportFormat) {
    if (!checkExportAllowed()) return;
    setExporting(true);
    try {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await fetchReportFile(REPORTS[report].address, { ...asked, format }));
      link.download = `${report}-${asked.from}-to-${asked.to}.${format}`;
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not export the report') });
    } finally {
      setExporting(false);
      // The line is written before the file is sent, so it can be there even when the answer got lost.
      if (report === 'joiners-and-leavers') void queryClient.invalidateQueries({ queryKey: ['hr-history'] });
    }
  }
  return { exporting, save };
}
