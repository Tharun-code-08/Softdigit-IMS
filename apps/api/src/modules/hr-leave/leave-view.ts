import { workingPeriod } from '../hr-setup/roster-day';
import { formatDay } from '../payroll/pay-lines';
import { asOfDay, balancesOf, entriesOf, lateDays, openingOf, sumOf, yearLines, type Balance } from './balance';
import type { BalanceRowDto, LeaveLineDto, PersonLeaveDto } from './leave-balances.dto';
import { leaveYears, type LeaveYear } from './leave-year';
import type { LeaveFacts, LeaveStaff } from './leave.loader';
import { misplacedCredits } from './misplaced-credits';
import { hasOpening, openingTypes } from './opening-check';

/** What the pages show of somebody's leave. No database here. */
export function balanceRow(person: LeaveStaff, shop: BalanceRowDto['shop'], { types, start, today }: LeaveFacts): BalanceRowDto {
  const balances = balancesOf(person, types, start, asOfDay(person, start, today));
  const lateOf = ({ typeId, left }: Balance) => lateDays(entriesOf(person, types.find(({ id }) => id === typeId)!, start, today), left!, today);
  const late = balances.filter(({ kind }) => kind === 'DAY_OFF_OWED').map(lateOf);
  return { employeeId: person.id, name: person.name, employeeCode: person.employeeCode, designation: person.designation, shop, balances, noJoiningDay: !person.joiningDate, lateDays: sumOf(late) };
}

/** Every leave year in which somebody can have something, oldest first: also one after their last day, when a line stands there. */
export function yearsOf(person: LeaveStaff, { start, today }: LeaveFacts): LeaveYear[] {
  const days = [asOfDay(person, start, today), ...person.lines.map(({ day }) => day)].sort((a, b) => a.getTime() - b.getTime());
  return leaveYears(days[0] < start.from ? days[0] : start.from, days.at(-1)!, start.yearStart);
}

type OfYear = Pick<PersonLeaveDto, 'years' | 'year' | 'opening' | 'lines' | 'misplaced'>;
/** `nameOf`: of the logins that entered something. */
export function personYear(person: LeaveStaff, year: LeaveYear, facts: LeaveFacts, nameOf: (id: string) => string): OfYear {
  const { types, start, today } = facts;
  const asOf = asOfDay(person, start, today);
  const typeOf = new Map(types.map(({ id, name, shortName }) => [id, { id, name, shortName }]));
  const lines = yearLines(person, types, start, year, asOf).map(({ id, typeId, day, days, kind, reason, giveBy, enteredById, enteredAt, after }): LeaveLineDto => ({
    id, type: typeOf.get(typeId)!, day: formatDay(day), days, kind, reason, after,
    giveBy: giveBy && formatDay(giveBy), by: enteredById && nameOf(enteredById), at: enteredAt && enteredAt.toISOString(),
  }));
  return {
    years: yearsOf(person, facts).map((one) => one.year).reverse(),
    year: { year: year.year, from: formatDay(year.from), to: formatDay(year.to) },
    opening: workingPeriod(person, start.from, start.from) && {
      day: formatDay(start.from),
      days: openingTypes(types, start).filter((type) => hasOpening(person, type, start)).map(({ id }) => ({ typeId: id, days: openingOf(person.lines, id) })),
    },
    lines,
    misplaced: types.flatMap((type) => misplacedCredits(person, type, start, asOf).map((text) => ({ typeId: type.id, text }))),
  };
}
