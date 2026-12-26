import type { ListedRun } from '@/hooks/use-payroll';

/** What another last day does to the leaver runs that were made for the old one. A paid run stays as it is. */
export function leaverDraftText(runs: readonly ListedRun[] | undefined, employeeId: string, lastDay: string | undefined): string[] {
  const states = (runs ?? []).filter((run) => run.type === 'LEAVER' && !!lastDay && run.lastDay === lastDay && run.people?.some(({ id }) => id === employeeId)).map(({ status }) => status);
  // One that is no draft stops the change, so then no draft goes either.
  if (states.some((status) => status === 'REVIEW' || status === 'APPROVED')) return ['There is a leaver run for this day that is no draft. It has to go back to draft first.'];
  return states.includes('DRAFT') ? ['The draft of the leaver run is deleted, with what was typed for it. Start another one afterwards.'] : [];
}
