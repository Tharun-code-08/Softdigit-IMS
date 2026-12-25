import type { Prisma } from '@prisma/client';
import { normalizeSpaces } from '../../../common/utils/normalize';
import type { PayMonth } from '../month-pay';
import { arrearsFindings, monthFindings, type PfFindings } from './pf-checks';
import { arrearsFields, monthFields, type PfArrearsPerson, type PfMember, type PfMonthPerson } from './pf-fields';

/**
 * The text files that an employer uploads for PF: that of a month (ECR 2.0, 11 fields) and that of arrears (8 fields).
 * One line for each person and no heading.
 */
export type PfFile = PfFindings & {
  /** Null while something stops the file. */
  text: string | null;
};

/** Portals differ in both. Some also want the separator at the end of a line: that is a `lineEnd` of '#~#\r\n'. */
export type PfLayout = { separator: string; lineEnd: string };
export const PF_LAYOUT: PfLayout = { separator: '#~#', lineEnd: '\r\n' };

function fileOf<P extends PfMember>(people: P[], fieldsOf: (person: P) => (Prisma.Decimal | number)[], { separator, lineEnd }: PfLayout, findings: PfFindings): PfFile {
  if (findings.stops.length) return { text: null, ...findings };
  const lines = people
    .filter(({ uan }) => uan)
    .map((person) => [person.uan, normalizeSpaces(person.name), ...fieldsOf(person).map((field) => field.toFixed(0))].join(separator) + lineEnd);
  return { text: lines.join(''), ...findings };
}

/** The file of a month. Somebody without a UAN is not in it and is named in the warnings. `pensionPercent`: that of the month. */
export const pfMonthFile = (people: PfMonthPerson[], month: PayMonth, pensionPercent: number, layout = PF_LAYOUT): PfFile =>
  fileOf(people, (person) => monthFields(person, month), layout, monthFindings(people, month, pensionPercent, layout.separator));

/** The file of arrears. It names no month, and nobody can be in it twice. */
export const pfArrearsFile = (people: PfArrearsPerson[], pensionPercent: number, layout = PF_LAYOUT): PfFile =>
  fileOf(people, arrearsFields, layout, arrearsFindings(people, pensionPercent, layout.separator));
