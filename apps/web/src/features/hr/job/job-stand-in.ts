import { refusal } from '../api/stand-in';
import { addDays, addMonths, formatDay } from '../data/dates';
import * as sample from '../data/sample';
import { JOB_FIELDS, type Job, type JobChange, type JobChoices, type JobFacts, type JobField, type JobLine, type LastDay, type LastDayEntry, type Ref } from './job-types';

/*
  Job lines in memory, on made-up people. It keeps the rules the page relies on: a change is carried into the later
  lines, managers never form a circle, and a last day takes back what would start after it.
*/
type Line = { from: string | null; facts: JobFacts; own: JobField[]; reason: string | null; by: string | null; at: string | null };
type Person = Ref & { employeeCode: string; version: number; joiningDay: string; lines: Line[]; lastDay: LastDay | null };

const ME = 'Suganya Natarajan';
const TODAY = sample.TODAY;
const FIRST_OPEN_DAY = `${addMonths(TODAY.slice(0, 7), -1)}-01`;
const LAST_OPEN_DAY = addDays(TODAY, 365);

const shops: Ref[] = sample.shops().map(({ id, name }) => ({ id, name }));
const named = (list: Ref[], id: string | null | undefined) => list.find((entry) => entry.id === id) ?? null;

let departments: Ref[];
let people: Person[];

export function resetJobs() {
  const staff = sample.employees();
  departments = [...new Set(staff.map((employee) => employee.department))].sort().map((name) => ({ id: name.toLowerCase(), name }));
  const refOf = (id: string) => {
    const person = staff.find((employee) => employee.id === id);
    return person ? { id, name: person.name, employeeCode: id } : null;
  };
  people = staff.map((employee) => ({
    id: employee.id, name: employee.name, employeeCode: employee.id, version: 1, joiningDay: employee.joined, lastDay: null,
    lines: [{
      from: null, own: [], reason: null, by: null, at: null,
      facts: {
        shop: named(shops, employee.shopId), department: departments.find((department) => department.name === employee.department) ?? null,
        designation: employee.designation, manager: refOf(employee.reportsTo), employmentType: 'FULL_TIME', legalGroup: null, apprentice: false,
      },
    }],
  }));
  const priya = find('EMP-00011');
  Object.assign(priya.lines[0].facts, { designation: 'Sales Trainee', apprentice: true });
  store(priya, '2025-03-01', { designation: 'Sales Associate', apprentice: false }, 'Training finished', '2025-02-24');
  store(priya, '2027-02-01', { department: named(departments, 'accounts') }, 'Moves to the accounts team', '2026-12-18');
  find('EMP-00003').lastDay = { day: '2026-12-31', kind: 'RESIGNED', reason: null, by: ME, at: '2026-12-02', loginSendsUntil: '2027-01-02', loginClosedAt: null };
}

function find(id: string): Person {
  const person = people.find((entry) => entry.id === id);
  if (!person) throw refusal('NOT_FOUND', 'This employee does not exist.');
  return person;
}

const lineOn = (lines: Line[], day: string) => lines.filter((line) => line.from === null || line.from <= day).at(-1)!;

/** Later lines take each field they did not change themselves from the line before. A line without a change of its own goes. */
function carried(lines: Line[]): Line[] {
  const sorted = [...lines].sort((a, b) => (a.from ?? '').localeCompare(b.from ?? ''));
  const kept: Line[] = [];
  for (const line of sorted) {
    const before = kept.at(-1);
    if (before && line.own.length === 0) continue;
    const own = Object.fromEntries(line.own.map((field) => [field, line.facts[field]]));
    kept.push(before ? { ...line, facts: { ...before.facts, ...own } } : line);
  }
  return kept;
}

function withChange(person: Person, from: string, patch: Partial<JobFacts>, reason: string, at: string): Line[] {
  const same = person.lines.find((line) => line.from === from);
  const fields = JOB_FIELDS.filter((field) => field in patch);
  const own = [...new Set([...(same?.own ?? []), ...fields])];
  const facts = { ...lineOn(person.lines, from).facts, ...patch };
  return carried([...person.lines.filter((line) => line !== same), { from, facts, own, reason, by: ME, at }]);
}
const store = (person: Person, ...change: [from: string, patch: Partial<JobFacts>, reason: string, at: string]) => { person.lines = withChange(person, ...change); };

/** Follows the managers upward on every day from `from` on when something changes. Meeting somebody again is a circle. */
function assertNoCircle(person: Person, lines: Line[], from: string) {
  const linesOf = (entry: Person) => (entry === person ? lines : entry.lines);
  const days = new Set([from, ...people.flatMap((entry) => linesOf(entry).flatMap((line) => (line.from && line.from > from ? [line.from] : [])))]);
  for (const day of days) {
    let next = lineOn(lines, day).facts.manager;
    for (let steps = 0; next && steps < people.length; steps += 1) {
      const above: Person = find(next.id);
      const manager = lineOn(linesOf(above), day).facts.manager;
      if (manager?.id === person.id) throw refusal('MANAGER_LOOP', `${above.name} reports to ${person.name}. Two people cannot report to each other.`, 'managerId');
      next = manager;
    }
  }
}

/** As on the server: not checked for a form that sends no version. */
type Loose<T extends { version: number }> = Omit<T, 'version'> & { version?: number };
function assertSame(person: Person, version: number | undefined) {
  if (version === undefined || version === person.version) return;
  throw refusal('CHANGED_MEANWHILE', `Changed by ${ME} in the meantime. Close this window and open it again.`, undefined, { by: ME, at: TODAY });
}

function assertOpenDay(day: string, field: string) {
  if (day < FIRST_OPEN_DAY) throw refusal('DAY_TOO_EARLY', `Choose ${formatDay(FIRST_OPEN_DAY)} or later.`, field);
  if (day > LAST_OPEN_DAY) throw refusal('DAY_TOO_LATE', `Choose a day before ${formatDay(addDays(LAST_OPEN_DAY, 1))}.`, field);
}

export function job(id: string): Job {
  const person = find(id);
  const current = lineOn(person.lines, TODAY);
  const lines = person.lines.map(({ facts, own, ...line }): JobLine => ({
    ...facts, ...line, changed: own,
    state: line.from && line.from > TODAY ? 'COMING' : line.from === current.from ? 'CURRENT' : 'PAST',
  }));
  return {
    version: person.version, joiningDay: person.joiningDay, lines: lines.reverse(), lastDay: person.lastDay, canChange: true,
    leads: people.filter((entry) => lineOn(entry.lines, TODAY).facts.manager?.id === id).map((entry) => ({ id: entry.id, name: entry.name })),
  };
}

export const jobPeople = (): Ref[] => people.map(({ id, name }) => ({ id, name }));
export const jobChoices = (id: string): JobChoices => ({
  shops, departments,
  managers: people.filter((entry) => entry.id !== id && !entry.lastDay).map(({ id: managerId, name, employeeCode }) => ({ id: managerId, name, employeeCode })),
});

export function changeJob(id: string, { version, from, reason, shopId, departmentId, managerId, ...rest }: Loose<JobChange>): Job {
  const person = find(id);
  assertSame(person, version);
  assertOpenDay(from, 'from');
  if (from < person.joiningDay) throw refusal('BEFORE_JOINING', `${person.name} joins on ${formatDay(person.joiningDay)}.`, 'from');
  if (person.lastDay && from > person.lastDay.day) throw refusal('AFTER_LAST_DAY', `The last day is ${formatDay(person.lastDay.day)}.`, 'from');
  const manager = managerId ? find(managerId) : null;
  const patch: Partial<JobFacts> = {
    ...rest,
    ...(shopId !== undefined && { shop: named(shops, shopId) }),
    ...(departmentId !== undefined && { department: named(departments, departmentId) }),
    ...(managerId !== undefined && { manager: manager && { id: manager.id, name: manager.name, employeeCode: manager.employeeCode } }),
  };
  const lines = withChange(person, from, patch, reason, TODAY);
  assertNoCircle(person, lines, from);
  Object.assign(person, { lines, version: person.version + 1 });
  return job(id);
}

export function takeBackJobChange(id: string, from: string, version?: number): Job {
  const person = find(id);
  assertSame(person, version);
  if (from <= TODAY) throw refusal('CHANGE_HAS_STARTED', 'This change has started. Enter another one from today.');
  const lines = carried(person.lines.filter((line) => line.from !== from));
  assertNoCircle(person, lines, from);
  Object.assign(person, { lines, version: person.version + 1 });
  return job(id);
}

export function changeJoiningDay(id: string, { day, version }: { day: string; reason: string; version?: number }): Job {
  const person = find(id);
  assertSame(person, version);
  if (day > LAST_OPEN_DAY) assertOpenDay(day, 'day');
  if (person.lastDay && day > person.lastDay.day) throw refusal('AFTER_LAST_DAY', `The last day is ${formatDay(person.lastDay.day)}.`, 'day');
  const next = person.lines.find((line) => line.from && line.from !== person.joiningDay && line.from < day);
  if (next) throw refusal('AFTER_JOB_CHANGE', `The job changed on ${formatDay(next.from!)}. Choose that day or an earlier one.`, 'day');
  // A change that started on the old joining day moves with it.
  const lines = person.lines.map((line) => (line.from === person.joiningDay ? { ...line, from: day } : line));
  Object.assign(person, { joiningDay: day, lines, version: person.version + 1 });
  return job(id);
}

export function setLastDay(id: string, { version, day, kind, reason }: Loose<LastDayEntry>): Job {
  const person = find(id);
  assertSame(person, version);
  if (day !== person.lastDay?.day) assertOpenDay(day, 'day');
  if (day < person.joiningDay) throw refusal('BEFORE_JOINING', `${person.name} joined on ${formatDay(person.joiningDay)}.`, 'day');
  person.lastDay = { day, kind, reason: reason || null, by: ME, at: TODAY, loginSendsUntil: addDays(day > TODAY ? day : TODAY, 2), loginClosedAt: null };
  person.lines = carried(person.lines.filter((line) => !line.from || line.from <= day));
  person.version += 1;
  return job(id);
}

export function takeBackLastDay(id: string, version?: number): Job {
  const person = find(id);
  assertSame(person, version);
  Object.assign(person, { lastDay: null, version: person.version + 1 });
  return job(id);
}

resetJobs();
