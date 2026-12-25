import { useState } from 'react';
import { fetchReportFile, type Report, type ReportAsked, type ReportFormat } from '@/hooks/use-attendance-reports';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { checkExportAllowed } from '@/lib/export-gate';

/** Saves a report as a file, with the people the page shows. */
export function useReportFile() {
  const [exporting, setExporting] = useState(false);
  async function save(report: Report, asked: ReportAsked & { search?: string }, format: ReportFormat) {
    if (!checkExportAllowed()) return;
    setExporting(true);
    try {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await fetchReportFile(report, { ...asked, format }));
      link.download = `${report}-${asked.from}-to-${asked.to}.${format}`;
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not export the report') });
    } finally {
      setExporting(false);
    }
  }
  return { exporting, save };
}
