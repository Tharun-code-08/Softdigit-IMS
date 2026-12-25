import type { EmploymentType, HrLeavingKind } from '@prisma/client';
import { fill, type Table } from '../../common/spreadsheets/table-file';
import { factsOn, type JobFacts } from './job-lines';
import type { JobState } from './job-state';

/** Who joined and who left in a period, and the table for a file. No database here. */

export const JOINERS_LEAVERS = 'joiners-and-leavers';
export const TITLE = 'Joiners and leavers';
export type Step = 'JOINED' | 'LEFT';
type Named = { id: string; name: string };

/** `job`: what held on that day. `leaving`: how the job ended, only for LEFT. */
export type StepOfPerson = { step: Step; day: Date; job: JobFacts; leaving: HrLeavingKind | null };
export type JoinerLeaverLine = {
  employeeId: string; name: string; employeeCode: string; step: Step; day: string;
  shop: Named | null; department: Named | null; designation: string | null; employmentType: EmploymentType; leaving: HrLeavingKind | null;
};

/** Somebody who joined and left in the same period has both. */
export function stepsIn({ person: { joiningDate, exitDate }, lines, lastDay }: JobState, from: Date, to: Date): StepOfPerson[] {
  const step = (name: Step, day: Date | null): StepOfPerson[] =>
    (day && day >= from && day <= to ? [{ step: name, day, job: factsOn(lines, day), leaving: name === 'LEFT' ? (lastDay?.kind ?? null) : null }] : []);
  return [...step('JOINED', joiningDate), ...step('LEFT', exitDate)];
}

const STEP: Record<Step, string> = { JOINED: 'Joined', LEFT: 'Left' };
const EMPLOYMENT: Record<EmploymentType, string> = { FULL_TIME: 'Full time', PART_TIME: 'Part time', CONTRACT: 'Contract', INTERN: 'Intern' };
const LEAVING: Record<HrLeavingKind, string> = {
  RESIGNED: 'Resigned', DISMISSED: 'Dismissed', RETRENCHED: 'Retrenched', CONTRACT_ENDED: 'Contract ended', RETIRED: 'Retired', DIED: 'Died', OTHER: 'Other',
};

/** The words are those of the page. */
export const tableOf = (lines: JoinerLeaverLine[]): Table => fill(lines, [
  ['Employee number', (line) => line.employeeCode], ['Name', (line) => line.name],
  ['Joined or left', (line) => STEP[line.step]], ['Day', (line) => line.day],
  ['Shop', (line) => line.shop?.name ?? ''], ['Department', (line) => line.department?.name ?? ''], ['Designation', (line) => line.designation ?? ''],
  ['Employment type', (line) => EMPLOYMENT[line.employmentType]], ['How the job ended', (line) => (line.leaving ? LEAVING[line.leaving] : '')],
]);

/** The oldest day first, and the people of a day by name. */
export const byDay = (a: JoinerLeaverLine, b: JoinerLeaverLine) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name) || a.employeeId.localeCompare(b.employeeId);
