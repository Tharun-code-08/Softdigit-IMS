import type { Employee } from '@prisma/client';
import { hasLeft } from '../employees/leaving';
import { workingPeriod, type Employment } from '../hr-setup/roster-day';
import { versionOn, type FromDay } from '../hr-setup/shift-times';
import { parseDay } from '../payroll/pay-lines';

/** Somebody or something a line of the setup list names. */
export type Named = { id: string; name: string };
export type PersonRow = Named & Employment & Pick<Employee, 'dateOfBirth' | 'gender' | 'designation' | 'fatherOrHusbandName' | 'shopId' | 'reportsToId'> & {
  jobLines: (FromDay & { legalGroup: string | null })[];
  usualShifts: unknown[];
};

export const REGISTER_FACTS = ['father’s or husband’s name', 'gender', 'designation', 'legal group'] as const;
export type RegisterFact = (typeof REGISTER_FACTS)[number];

export const byName = (a: Named, b: Named) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
const named = (people: PersonRow[]): Named[] => people.map(({ id, name }) => ({ id, name })).sort(byName);

/** From this day on staff can ask for the notice in Tamil. */
const TAMIL_FROM = parseDay('2027-05-13');
export const needsTamil = (notice: { textTamil: string | null } | null, today: Date) => !!notice && !notice.textTamil && today >= TAMIL_FROM;

/** What is missing about the people of a company. "Working" is somebody who works here today or later. */
export function peopleFacts(everybody: readonly PersonRow[], today: Date) {
  const byId = new Map(everybody.map((person) => [person.id, person]));
  const works = (person: PersonRow | undefined) => !!person && workingPeriod(person, today, null) !== null;
  const working = everybody.filter(works);
  const without = (isMissing: (person: PersonRow) => boolean) => named(working.filter(isMissing));
  const managerOf = ({ reportsToId }: PersonRow) => (reportsToId ? byId.get(reportsToId) : undefined);
  const unmanaged = working.filter((person) => { const manager = managerOf(person); return manager && !works(manager); });
  const factsMissing = working.map((person) => ({ person, facts: missingFacts(person, today) })).filter(({ facts }) => facts.length);
  return {
    working: named(working),
    withoutJoiningDay: without((person) => !person.joiningDate),
    pastLastDay: named(everybody.filter((person) => !hasLeft(person) && !!person.exitDate && person.exitDate < today)),
    withoutBirthDate: without((person) => !person.dateOfBirth),
    withoutFacts: { people: named(factsMissing.map(({ person }) => person)), facts: REGISTER_FACTS.filter((fact) => factsMissing.some(({ facts }) => facts.includes(fact))) },
    managersLeft: { managers: named([...new Set(unmanaged.map(managerOf))].filter((manager) => manager !== undefined)), people: named(unmanaged) },
    circles: circlesOf(working, byId),
    withoutManager: without((person) => !person.reportsToId),
    managers: named([...new Set(working.map(managerOf))].filter((manager) => manager !== undefined && works(manager)) as PersonRow[]),
    withoutUsualShift: without((person) => !person.usualShifts.length),
    shopsWithStaff: new Set(working.flatMap(({ shopId }) => shopId ?? [])),
  };
}
export type PeopleFacts = ReturnType<typeof peopleFacts>;

/** On the first day somebody works here from today on: the legal group of a coming job counts from then. */
function missingFacts(person: PersonRow, today: Date): RegisterFact[] {
  const day = person.joiningDate && person.joiningDate > today ? person.joiningDate : today;
  const has: Record<RegisterFact, unknown> = {
    'father’s or husband’s name': person.fatherOrHusbandName?.trim(),
    gender: person.gender?.trim(),
    designation: person.designation?.trim(),
    'legal group': versionOn(person.jobLines, day)?.legalGroup,
  };
  return REGISTER_FACTS.filter((fact) => !has[fact]);
}

/** Every circle of managers, each with its people in their order. */
function circlesOf(working: PersonRow[], byId: Map<string, PersonRow>): Named[][] {
  const seen = new Set<string>();
  const circles: Named[][] = [];
  for (const { id } of [...working].sort(byName)) {
    const chain: string[] = [];
    let next: string | null | undefined = id;
    while (next && !seen.has(next) && !chain.includes(next)) {
      chain.push(next);
      next = byId.get(next)?.reportsToId;
    }
    if (next && !seen.has(next)) circles.push(chain.slice(chain.indexOf(next)).map((member) => ({ id: member, name: byId.get(member)!.name })));
    chain.forEach((member) => seen.add(member));
  }
  return circles;
}
