import { normalizeSpaces } from '../../../common/utils/normalize';
import { employedDays, type PayMonth } from '../month-pay';
import { daysInclusive } from '../pay-lines';
import { unpaidDaysInFile, wholeRupees, type PfAmounts, type PfArrearsPerson, type PfMember, type PfMonthPerson } from './pf-fields';

export type PfCode =
  | 'NOBODY' | 'NO_UAN' | 'UAN_FORM' | 'UAN_TWICE' | 'NO_NAME' | 'NAME_SIGN' | 'NAME_UNUSUAL' | 'NOT_WHOLE' | 'NOT_EMPLOYED' | 'UNPAID_DAYS' | 'HALF_DAY'
  | 'SPLIT_ANEW' | 'UAN_CHANGED' | 'PF_ABOVE_GROSS' | 'PENSION_WAGES_ABOVE_PF' | 'PENSION_PART_TOO_HIGH';
/** `employeeId` and `name` are null when it is about the whole file. The name stands in the text as it is here. */
export type PfFinding = { code: PfCode; employeeId: string | null; name: string | null; text: string };
/** What stops a file, and what HR only has to know. */
export type PfFindings = { stops: PfFinding[]; warnings: PfFinding[] };

/** The texts that hold, as findings about one person. */
const findingsOf = ({ employeeId, name }: PfMember, texts: Partial<Record<PfCode, string | false>>): PfFinding[] =>
  Object.entries(texts).flatMap(([code, text]) => (text ? [{ code: code as PfCode, employeeId, name: name || null, text }] : []));

const isWhole = (amount: PfAmounts[keyof PfAmounts]) => amount.isInteger() && !amount.isNegative();

/** UAN, name and amounts that no file can hold. */
function memberStops<P extends PfMember & PfAmounts>(person: P, inFile: P[], separator: string): PfFinding[] {
  const { name, uan, pfWages, pensionWages, insuranceWages, employeeShare, pensionPart, employerShare } = person;
  const shown = normalizeSpaces(name);
  // One sign of the separator is enough: beside the real one it can be read as the end of the field.
  const hasSign = [...separator].some((sign) => shown.includes(sign)) || /\p{Cc}/u.test(shown);
  return findingsOf(person, {
    UAN_FORM: !/^\d{12}$/.test(uan!) && `The UAN of ${name} does not have 12 digits.`,
    UAN_TWICE: inFile.some((other) => other !== person && other.uan === uan) && `The UAN of ${name} is in the file twice.`,
    NO_NAME: !shown && 'Somebody has no name.',
    NAME_SIGN: hasSign && `The name of ${name} has a sign that the file uses to separate its fields.`,
    NOT_WHOLE: ![pfWages, pensionWages, insuranceWages, employeeShare, pensionPart, employerShare].every(isWhole) && `An amount of ${name} is not in whole rupees or is below 0.`,
  });
}

/** Other letters fit into the file, but the portal may not take them. */
const nameWarnings = (person: PfMember) =>
  findingsOf(person, { NAME_UNUSUAL: /[^A-Za-z. ]/.test(normalizeSpaces(person.name)) && `The name of ${person.name} has more than English letters, dots and spaces. The portal may refuse it.` });

function pensionProblems(person: PfMember & PfAmounts, pensionPercent: number): PfFinding[] {
  const { name, pfWages, pensionWages, pensionPart } = person;
  const most = wholeRupees(pensionWages.mul(pensionPercent).div(100));
  return findingsOf(person, {
    PENSION_WAGES_ABOVE_PF: pensionWages.gt(pfWages) && `The pension wages of ${name} are higher than the PF wages.`,
    PENSION_PART_TOO_HIGH: pensionPart.gt(most) && `The pension part of ${name} is higher than ${pensionPercent}% of the pension wages.`,
  });
}

function monthStops(person: PfMonthPerson, month: PayMonth): PfFinding[] {
  const { name, gross, pfWages, unpaidDays } = person;
  const employed = employedDays(person, month);
  const days = employed ? daysInclusive(employed.from, employed.to) : 0;
  return findingsOf(person, {
    NOT_EMPLOYED: !employed && `${name} was not employed in this month.`,
    UNPAID_DAYS: employed !== null && !(unpaidDays >= 0 && unpaidDays <= days) && `The unpaid days of ${name} must be from 0 to ${days}, the days of employment in this month.`,
    PF_ABOVE_GROSS: pfWages.gt(wholeRupees(gross)) && `The PF wages of ${name} are higher than the whole pay.`,
  });
}

const halfDayWarnings = (person: PfMonthPerson, month: PayMonth) =>
  findingsOf(person, {
    HALF_DAY: !Number.isInteger(person.unpaidDays) && !person.pfWages.isZero()
      && `${person.name} has ${person.unpaidDays} unpaid days. The file says ${unpaidDaysInFile(person, month)}, because it has no half days.`,
  });

/** What no file can put right after the return was approved. `isSplit`: isSplitAnew. */
export const portalFindings = (person: PfMember, { isSplit, hasOtherUan }: { isSplit: boolean; hasOtherUan: boolean }): PfFinding[] =>
  findingsOf(person, {
    SPLIT_ANEW: isSplit && `The share of the company for ${person.name} is split between pension and provident fund in another way than in the approved return. Nothing more is due for that. Correct it at the portal.`,
    UAN_CHANGED: hasOtherUan && `The UAN of ${person.name} is another one than in the approved return. Correct it at the portal.`,
  });

/** The people who can stand in a file, and what is said when somebody cannot. */
function sorted<P extends PfMember>(people: P[]) {
  const inFile = people.filter(({ uan }) => uan);
  const nobody: PfFinding[] = inFile.length ? [] : [{ code: 'NOBODY', employeeId: null, name: null, text: 'There is nobody for this file.' }];
  const without = people.flatMap((person) => findingsOf(person, { NO_UAN: !person.uan && `${person.name} has no UAN and is not in the file.` }));
  return { inFile, nobody, without };
}

/** The checks before the file of a month. Only the portal knows whether a UAN is linked to the company. */
export function monthFindings(people: PfMonthPerson[], month: PayMonth, pensionPercent: number, separator: string): PfFindings {
  const { inFile, nobody, without } = sorted(people);
  return {
    stops: [...nobody, ...inFile.flatMap((person) => [...memberStops(person, inFile, separator), ...monthStops(person, month), ...pensionProblems(person, pensionPercent)])],
    warnings: [...without, ...inFile.flatMap((person) => [...nameWarnings(person), ...halfDayWarnings(person, month)])],
  };
}

/** Before the file of arrears. The limits of the pension only warn: a difference of two rounded amounts can be a rupee above them. */
export function arrearsFindings(people: PfArrearsPerson[], pensionPercent: number, separator: string): PfFindings {
  const { inFile, nobody, without } = sorted(people);
  return {
    stops: [...nobody, ...inFile.flatMap((person) => memberStops(person, inFile, separator))],
    warnings: [...without, ...inFile.flatMap((person) => [...nameWarnings(person), ...pensionProblems(person, pensionPercent)])],
  };
}
