import { useState } from 'react';
import { api } from '@/api/client';
import { showToast } from '@/components/Toast';
import { fetchHrApprovals } from '@/hooks/use-hr-approvals';
import { usePlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import type { HrApprovalsAsked, HrLineOf, HrTab } from '@/lib/hr/approval-line';
import { exportRecord, type ExportFile } from '@/lib/hr/approvals-export';
import { companyToday } from '@/lib/hr/clock';
import { isDoorClosed } from '@/lib/hr/hr-door';
import { shareHrFile } from '@/lib/hr/share-file';
import { hrIdentity } from '@/lib/hr/who';
import { isReadOnlyPlan, readOnlyWords } from '@/lib/plan-facts';
import { useAuthStore } from '@/store/authStore';
import { isLocked } from '@/store/lockStore';

/** Long enough to read why there is no file. */
const WHY_MS = 6_000;

const whoIsHere = () => hrIdentity(useAuthStore.getState().user);

/** One for all lists: another list is a new one on the page, and a second file would take the first away while it is shared. */
let isExporting = false;

/** Makes a file of a list and hands it to the phone's share sheet, only once the server has written down who exported what. */
export function useHrExport() {
  const plan = usePlan();
  const [exporting, setExporting] = useState(false);

  async function share<T extends HrTab>(tab: T, asked: HrApprovalsAsked, fileOf: (lines: HrLineOf<T>[], today: string) => ExportFile): Promise<void> {
    if (isExporting) return;
    if (isReadOnlyPlan(plan)) return showToast(readOnlyWords(plan?.reason ?? null), 'error', WHY_MS);
    isExporting = true;
    setExporting(true);
    const whose = whoIsHere();
    // Each answer can take a while: nothing leaves the phone for somebody else, or while it is locked.
    const mayGoOn = () => whoIsHere() === whose && !isDoorClosed() && !isLocked();
    try {
      const today = companyToday();
      const lines = await fetchHrApprovals(tab, asked);
      if (!mayGoOn()) return;
      await api.post('/attendance/exported', { ...exportRecord(tab, lines, today), shopId: asked.shopId });
      if (!mayGoOn()) return;
      await shareHrFile({ ...fileOf(lines, today), mimeType: 'text/csv' });
    } catch (error) {
      showToast(getApiErrorMessage(error, 'Could not export the list'), 'error', WHY_MS);
    } finally {
      isExporting = false;
      setExporting(false);
    }
  }
  return { exporting, share };
}
