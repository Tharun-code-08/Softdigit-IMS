import type { BooksProblem } from '../../../common/ledger-port/payroll-port';
import { inWords } from '../../hr-setup/refusals';
import { bookedPeople, type BookedSlip, salaryAmounts, standsAlone } from './salary-amounts';

/** What people are told about the entry of a run. No database here. */

export const listed = (names: readonly string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

export function problemText(problem: BooksProblem): string {
  if (problem.code === 'NO_ACCOUNT') return `No account in the books for ${listed(problem.names)}, or one that takes no entries. Choose it on Pay setup.`;
  const { state, period } = problem;
  const day = inWords(problem.day);
  if (state === 'LOCKED') return `${period ?? 'The month'} is locked in the books, so nothing can be entered on ${day}. Ask for the month to be opened in Accounting.`;
  if (state === 'CLOSED') return `${period ?? 'The month'} is closed for good in the books. Ask your accountant.`;
  return `No financial year in the books holds ${day}. Ask for it to be added in Accounting.`;
}

const WITHOUT_NAME = 'with PF, ESI and taxes, but without a name.';

/** A run without an entry of its own, with pay that is hidden. */
export const PAYMENTS_SHOW = 'This run makes no entry, because your books start later. But each payment after that day is an entry of its own: everybody who can open the books sees its amount, but no name.';

/** Whose pay the books show to everybody who can open them. The one who approves has to know it first. Null: nobody's. */
export function mustKnowText({ ownerOnly }: { ownerOnly: boolean }, slips: readonly BookedSlip[], nameOf: (employeeId: string) => string): string | null {
  const alone = standsAlone(slips);
  const people = bookedPeople(slips).size;
  if (people === 1) return `This entry is the pay of one person. Everybody who can open the books sees it, ${WITHOUT_NAME}`;
  const sentences = ownerOnly && slips.some((slip) => salaryAmounts(slip).length > 0) ? ['Your own run goes into the books too. Everybody who can open the books sees its totals, and later each payment on its own, but no name.'] : [];
  if (alone.length) sentences.push(`${listed(alone.map(nameOf))} ${alone.length === 1 ? 'is the only one' : 'are each the only one'} of this run in a shop. Everybody who can open the books sees that pay there, ${WITHOUT_NAME}`);
  return sentences.join(' ') || null;
}
