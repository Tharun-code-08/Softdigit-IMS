import { syncCrmSteps } from '@/lib/crm/send-steps';
import { syncWarehouseQueue } from '@/lib/warehouse-queue';

/**
 * Sends all that waits on this phone for the company that is open: the receipts and issues, and what was done in the CRM. Each of the two is
 * tried, also when the other one fails. Throws the first reason why something could not be sent.
 */
export async function sendAllThatWaits(): Promise<void> {
  const ends = await Promise.allSettled([syncWarehouseQueue(), syncCrmSteps()]);
  const failed = ends.find((end): end is PromiseRejectedResult => end.status === 'rejected');
  if (failed) throw failed.reason;
}
