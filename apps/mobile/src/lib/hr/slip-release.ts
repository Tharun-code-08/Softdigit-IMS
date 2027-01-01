import { formatMonth } from '@/lib/hr/dates';
import type { PayslipRelease } from '@/lib/hr/pay-types';
import { people } from '@/lib/hr/payroll-format';
import type { FullPayslip, FullRun } from '@/lib/hr/run-types';

/** Giving out the payslips of an approved run, and their PDFs. The website's features/hr/payslips/ReleasePayslips. */

const NOT_GIVEN: PayslipRelease = { released: null, version: 0, file: null, opened: null };
type Slip = Pick<FullPayslip, 'release'>;
export const releaseOf = ({ release }: Slip): PayslipRelease => release ?? NOT_GIVEN;
export const isOut = (slip: Slip) => releaseOf(slip).released !== null;
/** There is a PDF, which a payslip that was taken back has no more. */
export const isReady = (slip: Slip) => isOut(slip) && releaseOf(slip).file === 'READY';
export const isMaking = (slip: Slip) => isOut(slip) && releaseOf(slip).file === 'MAKING';

const slipsText = (count: number) => `${count} ${count === 1 ? 'payslip' : 'payslips'}`;
export const releasedText = (count: number) => `${slipsText(count)} released`;

/**
 * Where the payslips of a run stand, and whom the button would give theirs. The server gives out all payslips of a person together, so they are
 * ticked by the person. `ticked`: nobody means everybody who has none yet.
 */
export function releaseView({ payslips }: Pick<FullRun, 'payslips'>, ticked: ReadonlySet<string>) {
  const [out, open] = [payslips.filter(isOut), payslips.filter((slip) => !isOut(slip))];
  const chosen = open.filter(({ employeeId }) => ticked.has(employeeId));
  const ready = out.filter(isReady).length;
  const isWaiting = out.some(isMaking);
  return {
    title: open.length === 0 ? 'All payslips are released' : `${out.length} of ${payslips.length} payslips are released`,
    isAllOut: open.length === 0,
    toRelease: chosen.length > 0 ? chosen : open,
    label: chosen.length > 0 ? `Release ${chosen.length}` : 'Release all',
    /** All PDFs as one ZIP. Null: nothing is given out yet. */
    zip: out.length === 0 ? null : { label: ready > 0 && ready < out.length && !isWaiting ? `Share ${ready} of ${out.length} PDFs` : 'Share all PDFs', isReady: ready > 0 && !isWaiting, isWaiting },
  };
}
/** Before the Owner hands on all PDFs of a run of HR: whoever was hidden after the approval is in the file, and nobody else gets them. Null: nothing to say. */
export const hiddenInZip = ({ ownerOnly, hiddenSinceCount = 0 }: Pick<FullRun, 'ownerOnly' | 'hiddenSinceCount'>, isOwner: boolean): string | null =>
  (isOwner && !ownerOnly && hiddenSinceCount > 0 ? `The file with all PDFs also has the pay of ${people(hiddenSinceCount)} that only you see now.` : null);
/** Who gets theirs, each once. */
export const peopleOf = (slips: readonly Pick<FullPayslip, 'employeeId'>[]): string[] => [...new Set(slips.map(({ employeeId }) => employeeId))];

/** `month`: of the run. */
export function releaseWords(slips: readonly FullPayslip[], month: string): { title: string; text: string } {
  const isOfRun = slips.every((slip) => (slip.month ?? month) === month);
  const they = isOfRun ? `They see their payslip for ${formatMonth(month)} in the HR app as soon as its PDF is made.` : 'They see their payslips in the HR app as soon as the PDFs are made, also those for an earlier month.';
  return { title: `Release the payslips of ${people(peopleOf(slips).length)}?`, text: `${they} When the run is sent back, the payslips are taken back too.` };
}
export const BEFORE_RELEASE = 'Nobody sees a payslip before it is released. It is due on the day of the payment at the latest.';
