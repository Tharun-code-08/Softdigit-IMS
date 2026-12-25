import type { SetupGroup, SetupLineDto, SetupState } from './setup-list.dto';
import type { Named, PeopleFacts, RegisterFact } from './setup-facts';

/** What a line says about itself; its key and its group come from where it stands. */
type Finding = { state: SetupState; count: number; text: string; to: string };

const EMPLOYEES = '/hr/employees';
const SETTINGS = '/hr/settings/company';
const NOTICE = '/hr/settings/privacy-notice';
const ROSTER = '/hr/roster';
const BALANCES = '/hr/leave/balances';

/** "Asha Rao", "Asha Rao and Bala Kumar", "Asha Rao, Bala Kumar and 3 more" */
export function names(all: readonly Named[]): string {
  const shown = all.map(({ name }) => name);
  if (shown.length > 3) return `${shown[0]}, ${shown[1]} and ${shown.length - 2} more`;
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}
/** The names with the verb that fits: `who(people, 'has', 'have')`. */
export const who = (all: readonly Named[], one: string, many: string) => `${names(all)} ${all.length === 1 ? one : many}`;
export const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

const done = (text: string, to: string, count = 0): Finding => ({ state: 'DONE', count, text, to });
/** The place in the record of the only person it is about, or else the list. */
const at = (people: readonly Named[], place: string) => (people.length === 1 ? `${EMPLOYEES}/${people[0].id}${place}` : EMPLOYEES);
const OVERVIEW = '';
const JOB = '?tab=job';
const FORM = '/edit';
/** The facts that are entered with the job, and not in the form. */
const OF_THE_JOB: readonly RegisterFact[] = ['designation', 'legal group'];

/** A line about people: done while nobody is in it. */
function about(state: SetupState, people: readonly Named[], place: string, text: string, otherwise: string): Finding {
  return people.length ? { state, count: people.length, text, to: at(people, place) } : done(otherwise, EMPLOYEES);
}

export type Numbers = { wrong: Named[]; twice: Named[]; missing: Named[] };
/** `former`: who is named, but cannot stand for HR any more. */
export type Contact = { name: string | null; former: string | null };
export type Notice = { isInForce: boolean; needsTamil: boolean; unread: Named[]; withoutYes: Named[] };
/** Whose full number is still saved. `ofEverybody`: nobody's numbers are hidden from the reader. */
export type WholeAadhaar = { people: Named[]; ofEverybody: boolean };
export type People = {
  facts: PeopleFacts;
  numbers: Numbers;
  /** Null: the logins for the phone app are not switched on. */
  managersNotJoined: Named[] | null;
  contact: Contact;
  /** Null: the privacy notice is not switched on. */
  notice: Notice | null;
  /** Null: the reader may not see such numbers, or they cannot be read at the moment, so nobody can say. */
  wholeAadhaar: WholeAadhaar | null;
  leaversWithLogin: Named[];
};

function employees({ facts: { working } }: People): Finding {
  if (!working.length) return { state: 'MISSING', count: 0, text: 'Nobody works here yet.', to: EMPLOYEES };
  return done(`${counted(working.length, 'person works', 'people work')} here.`, EMPLOYEES, working.length);
}

function registerFacts({ facts: { withoutFacts: { people, facts } } }: People): Finding {
  const place = facts.every((fact) => OF_THE_JOB.includes(fact)) ? JOB : FORM;
  return about('LOOK', people, place, `${who(people, 'has', 'have')} no ${facts.join(' or no ')}.`, 'Everybody has them.');
}

/** A wrong number stops the start; without one somebody only cannot be invited. */
function mobileNumbers({ numbers: { wrong, twice, missing } }: People): Finding {
  const people = [...wrong, ...twice, ...missing];
  const text = [
    wrong.length && `${who(wrong, 'has', 'have')} a number that is not an Indian mobile number.`,
    twice.length && `${who(twice, 'has', 'have')} a number that somebody else has too.`,
    missing.length && `${who(missing, 'has', 'have')} no mobile number and cannot be invited to the phone app.`,
  ].filter(Boolean).join(' ');
  return about(wrong.length || twice.length ? 'MISSING' : 'LOOK', people, FORM, text, 'Everybody has one.');
}

function managers({ facts: { managersLeft, circles, withoutManager } }: People): Finding {
  if (managersLeft.managers.length || circles.length) {
    const people = [...new Map([...managersLeft.people, ...circles.flat()].map((person) => [person.id, person])).values()];
    const text = [
      managersLeft.managers.length && `${who(managersLeft.managers, 'does', 'do')} not work here any more and still ${managersLeft.managers.length === 1 ? 'leads' : 'lead'} ${counted(managersLeft.people.length, 'person', 'people')}.`,
      ...circles.map((circle) => (circle.length === 1 ? `${names(circle)} is entered as their own manager.` : `${names(circle)} report to each other in a circle.`)),
    ].filter(Boolean).join(' ');
    return { state: 'MISSING', count: people.length, text, to: at(people, JOB) };
  }
  return about('LOOK', withoutManager, JOB, `${who(withoutManager, 'has', 'have')} no manager. HR decides about their requests.`, 'Everybody has one.');
}

const managersInApp = (people: readonly Named[]): Finding => about('LOOK', people, '?tab=login', `${who(people, 'has', 'have')} not joined yet.`, 'Every manager has joined.');

function contactPerson({ name, former }: Contact): Finding {
  if (name) return done(`${name} stands for HR.`, SETTINGS);
  const until = 'Until you name somebody, it is the Owner.';
  return { state: 'MISSING', count: 1, text: former ? `${former} no longer works for HR. ${until}` : `Nobody is named. ${until}`, to: SETTINGS };
}

function privacyNotice({ isInForce, needsTamil, unread, withoutYes }: Notice): Finding {
  if (!isInForce) return { state: 'MISSING', count: 1, text: 'No version is in force.', to: NOTICE };
  if (needsTamil) return { state: 'MISSING', count: 1, text: 'The version in force has no Tamil text.', to: NOTICE };
  const text = [
    unread.length && `${who(unread, 'has', 'have')} not read it yet.`,
    withoutYes.length && `${who(withoutYes, 'has', 'have')} a bank account here without having said yes to it.`,
  ].filter(Boolean).join(' ');
  if (!text) return done('Everybody has answered it.', NOTICE);
  return { state: 'LOOK', count: new Set([...unread, ...withoutYes].map(({ id }) => id)).size, text, to: `${NOTICE}?view=Who+has+read+it` };
}

/** The place in the record of the only person, or else the list with those who have left. */
const alsoLeft = (people: readonly Named[]) => (people.length === 1 ? at(people, OVERVIEW) : `${EMPLOYEES}?rows=all`);

function fullAadhaar({ people, ofEverybody }: WholeAadhaar): Finding {
  if (!people.length) return done(ofEverybody ? 'None is saved.' : 'None is saved for the people whose numbers you may see.', EMPLOYEES);
  return { state: 'LOOK', count: people.length, text: `A full Aadhaar number is still saved for ${names(people)}.`, to: alsoLeft(people) };
}

function leaverLogins(people: readonly Named[]): Finding {
  if (!people.length) return done('None is open.', EMPLOYEES);
  const isOne = people.length === 1;
  return {
    state: 'LOOK', count: people.length, to: alsoLeft(people),
    text: `${who(people, 'has', 'have')} left, and their paid ${isOne ? 'login is' : 'logins are'} still open. The Owner or an Admin closes ${isOne ? 'it' : 'them'} on the Users page.`,
  };
}

export function peopleLines(people: People): SetupLineDto[] {
  const { facts } = people;
  return lines('PEOPLE', {
    employees: employees(people),
    joiningDay: about('MISSING', facts.withoutJoiningDay, JOB, `${who(facts.withoutJoiningDay, 'has', 'have')} no joining day.`, 'Everybody has one.'),
    lastDay: about('MISSING', facts.pastLastDay, JOB, `${who(facts.pastLastDay, 'has', 'have')} a last day in the past, but ${facts.pastLastDay.length === 1 ? 'is' : 'are'} still marked as working.`, 'Nobody with a last day in the past is still marked as working.'),
    birthDate: about('MISSING', facts.withoutBirthDate, FORM, `${who(facts.withoutBirthDate, 'has', 'have')} no date of birth.`, 'Everybody has one.'),
    registerFacts: registerFacts(people),
    mobileNumbers: mobileNumbers(people),
    managers: managers(people),
    managersInApp: people.managersNotJoined && managersInApp(people.managersNotJoined),
    contactPerson: contactPerson(people.contact),
    fullAadhaar: people.wholeAadhaar && fullAadhaar(people.wholeAadhaar),
    leaverLogins: leaverLogins(people.leaversWithLogin),
    privacyNotice: people.notice && privacyNotice(people.notice),
  });
}

export type Attendance = {
  /** Shops where somebody works. */
  withoutLocation: Named[];
  shifts: number;
  withoutUsualShift: Named[];
  /** The shops with fewer holidays than there must be. `next` only near the end of a year. */
  holidays: { allowed: { national: number; festival: number }; year: number; short: Named[]; nextShort: Named[] };
  firstDay: { hasAny: boolean; without: Named[] };
};

function holidays({ holidays: { allowed, year, short, nextShort } }: Attendance): Finding {
  const fewer = (shops: Named[], of: number) => `${who(shops, 'has', 'have')} fewer than ${allowed.national} national or ${allowed.festival} festival holidays in ${of}.`;
  const to = `${ROSTER}/holidays`;
  if (short.length) return { state: 'MISSING', count: short.length, text: fewer(short, year), to };
  if (nextShort.length) return { state: 'LOOK', count: nextShort.length, text: fewer(nextShort, year + 1), to: `${to}?year=${year + 1}` };
  return done(`Every shop has ${allowed.national} national and ${allowed.festival} festival holidays.`, to);
}

function firstDay({ firstDay: { hasAny, without } }: Attendance): Finding {
  const to = `${ROSTER}/shops`;
  if (!hasAny) return { state: 'MISSING', count: without.length, text: 'No shop has one yet.', to };
  return without.length ? { state: 'LOOK', count: without.length, text: `${who(without, 'has', 'have')} none yet.`, to } : done('Every shop has one.', to);
}

export function attendanceLines(attendance: Attendance): SetupLineDto[] {
  const { withoutLocation, shifts, withoutUsualShift } = attendance;
  return lines('ATTENDANCE', {
    shopLocations: withoutLocation.length ? { state: 'MISSING', count: withoutLocation.length, text: `${who(withoutLocation, 'has', 'have')} no location.`, to: `${ROSTER}/shops` } : done('Every shop with staff has one.', `${ROSTER}/shops`),
    shifts: shifts ? done(`${counted(shifts, 'shift', 'shifts')}.`, `${ROSTER}/shifts`, shifts) : { state: 'MISSING', count: 0, text: 'There is none.', to: `${ROSTER}/shifts` },
    usualShift: withoutUsualShift.length ? { state: 'MISSING', count: withoutUsualShift.length, text: `${who(withoutUsualShift, 'has', 'have')} none.`, to: ROSTER } : done('Everybody has one.', ROSTER),
    holidays: holidays(attendance),
    firstDay: firstDay(attendance),
  });
}

/** `without`: who has no opening balance; null: leave has no first day yet. */
export function leaveLines(without: Named[] | null): SetupLineDto[] {
  const openingBalances = (): Finding => {
    if (!without) return { state: 'MISSING', count: 0, text: 'Leave has no first day yet.', to: '/hr/settings/leave' };
    if (!without.length) return done('Everybody has one.', BALANCES);
    return { state: 'MISSING', count: without.length, text: `${who(without, 'has', 'have')} no opening balance.`, to: without.length === 1 ? `${BALANCES}?open=${without[0].id}` : `${BALANCES}/import` };
  };
  return lines('LEAVE', { openingBalances: openingBalances() });
}

/** In their order; one that cannot be answered is left out, never shown as done. */
function lines(group: SetupGroup, findings: Record<string, Finding | null>): SetupLineDto[] {
  return Object.entries(findings).flatMap(([key, finding]) => (finding ? [{ key, group, ...finding }] : []));
}
