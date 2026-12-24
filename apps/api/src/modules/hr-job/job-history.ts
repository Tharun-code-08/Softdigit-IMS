import { changedFields, type HrChange } from '../employees/hr-history';
import { dayBefore, formatDay } from '../payroll/pay-lines';
import { changeDays, factsOn, JOB_FIELDS, type JobFacts, type Lines } from './job-lines';
import type { JobState } from './job-state';

/** The words of a change for the HR history: what was before, what is now, and from which day on. */
const between = (before: JobFacts, after: JobFacts) => changedFields(before, after, JOB_FIELDS);

export const entered = (before: Lines, after: Lines, from: Date): HrChange[] => [...between(factsOn(before, from), factsOn(after, from)), { field: 'from', from: null, to: formatDay(from) }];
export const takenBack = (before: Lines, after: Lines, from: Date): HrChange[] => [...between(factsOn(before, from), factsOn(after, from)), { field: 'from', from: formatDay(from), to: null }];

/** The changes that would have started after the last day and are gone, one by one. One that changed nothing is not missed. */
export function dropped(before: Lines, { person: { exitDate }, lines }: JobState): HrChange[][] {
  const left = new Set(changeDays(lines).map(Number));
  return changeDays(before).filter((day) => exitDate && day > exitDate && !left.has(day.getTime())).flatMap((day) => {
    const lost = between(factsOn(before, day), factsOn(before, dayBefore(day)));
    return lost.length ? [[...lost, { field: 'from', from: formatDay(day), to: null }]] : [];
  });
}
