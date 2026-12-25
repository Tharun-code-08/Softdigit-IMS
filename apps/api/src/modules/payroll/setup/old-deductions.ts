import { ConflictException } from '@nestjs/common';
import { inWords } from '../../hr-setup/refusals';
import { dayBefore } from '../pay-lines';
import { monthInWords } from '../pay-months';
import type { PartFacts } from './pay-parts';

/** A pay line that the start of the new payroll has ended. `to`: the last day that somebody had typed for it before. */
export type EndedLine = { lineId: string; to: string | null };

/**
 * A PF, ESI, tax or advance deduction that somebody types ends on the day before the first month: from then on it would be
 * taken twice. This is that day. Null: the part is another one, or the company has not started the new payroll.
 */
export function lastDayOfOldPart({ name, kind }: PartFacts, from: Date, firstMonth: Date | null): Date | null {
  if (!firstMonth || kind !== 'OLD_STATUTORY') return null;
  const last = dayBefore(firstMonth);
  if (from <= last) return last;
  throw new ConflictException({
    message: `"${name}" ends on ${inWords(last)}: from ${monthInWords(firstMonth)} on the new payroll takes PF, ESI, taxes and advances by itself.`,
    code: 'OLD_PART',
  });
}
