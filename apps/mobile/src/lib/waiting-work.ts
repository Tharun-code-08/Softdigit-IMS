/**
 * The one list of what waits on this phone until the server has it. Home, the page "Not sent yet", the sign-out, the choice of a company and the
 * sending in the background all ask it, so a new kind of work is one more entry here and nothing in those pages. Its rules are in lib/waiting-rules.
 *
 * Whoever adds a kind also has `waitingKeys.all` (lib/query-keys) read again at each change of it, writes through `workStorage` (lib/room), and
 * tells a refusal that nobody waited for (lib/waiting-news).
 */
import { crmSteps, syncCrmSteps } from '@/lib/crm/send-steps';
import { sumUp, type Listed, type Shown, type WaitingRow, type WaitingWork } from '@/lib/waiting-rules';
import { COUNTS } from '@/lib/waiting-counts';
import { PAPERS } from '@/lib/waiting-papers';
import { syncWarehouseQueue, warehouseQueue } from '@/lib/warehouse-queue';

export type WaitingKind = Shown & {
  /** All of it on this phone, whoever it is of. */
  rows: () => Promise<readonly WaitingRow[]>;
  /** Sends what waits for the person in the company that is open, each once. With nothing to send the server is not asked. Throws when nobody can say what became of it. */
  send: () => Promise<unknown>;
  /** In one write, so that the writes of a sending are not raced. */
  removeWhere: (match: (row: WaitingRow) => boolean) => Promise<unknown>;
};

const DOCUMENTS: WaitingKind = {
  id: 'documents',
  one: 'document',
  many: 'documents',
  rows: () => warehouseQueue.list(),
  send: syncWarehouseQueue,
  removeWhere: (match) => warehouseQueue.removeWhere(match),
};

const FROM_THE_CRM: WaitingKind = {
  id: 'crm',
  one: 'thing from the CRM',
  many: 'things from the CRM',
  rows: () => crmSteps.list(),
  send: syncCrmSteps,
  removeWhere: (match) => crmSteps.removeWhere(match),
};

export const WAITING_KINDS: readonly WaitingKind[] = [DOCUMENTS, FROM_THE_CRM, PAPERS, COUNTS];

/** What waits for this person. One kind that cannot be read does not hide the others. */
export async function readWaiting(userId: string, companyId: string | null | undefined): Promise<WaitingWork> {
  const listed = await Promise.all(WAITING_KINDS.map(async (kind): Promise<Listed> => ({ kind, rows: await kind.rows().catch(() => null) })));
  return sumUp(listed, userId, companyId);
}

/** Sends all that waits for the company that is open. Each kind is tried, also when another one fails. Throws the first reason why something could not be sent. */
export async function sendAllThatWaits(): Promise<void> {
  const ends = await Promise.allSettled(WAITING_KINDS.map((kind) => kind.send()));
  const failed = ends.find((end): end is PromiseRejectedResult => end.status === 'rejected');
  if (failed) throw failed.reason;
}

/** Takes off the phone what matches. Each kind is tried, also when another one fails. */
export async function removeWaiting(match: (row: WaitingRow) => boolean): Promise<void> {
  await Promise.allSettled(WAITING_KINDS.map((kind) => kind.removeWhere(match)));
}
