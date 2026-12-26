import type { ListedRun } from '@/hooks/use-payroll';

/** What another last day does to the leaver run of the person. The list of runs has only names, so the last day has to fit as well. */
export function leaverDraftText(runs: readonly ListedRun[] | undefined, name: string, lastDay: string | undefined): string[] {
  const run = lastDay && runs?.find((one) => one.type === 'LEAVER' && one.lastDay === lastDay && one.people?.includes(name));
  if (!run || run.status === 'PAID') return [];
  return run.status === 'DRAFT'
    ? ['The draft of the leaver run is deleted, with what was typed for it. Start another one afterwards.']
    : ['There is a leaver run for this day that is no draft. It has to go back to draft first.'];
}
