import { needsTamil, peopleFacts, type PersonRow } from './setup-facts';
import { attendanceLines, leaveLines, names, peopleLines, type Attendance, type People } from './setup-lines';

const day = (text: string) => new Date(`${text}T00:00:00Z`);
const TODAY = day('2026-12-24');
/** Somebody about whom nothing is missing, but the manager. */
const person = (name: string, more: Partial<PersonRow> = {}): PersonRow => ({
  id: name.toLowerCase(), name, status: 'ACTIVE', isActive: true, joiningDate: day('2024-03-04'), exitDate: null, dateOfBirth: day('1996-08-14'), gender: 'Female', designation: 'Packer',
  fatherOrHusbandName: 'Ravi', shopId: 's1', reportsToId: null, jobLines: [{ validFrom: null, legalGroup: 'WORKER' }], usualShifts: [{}], ...more,
});
const facts = (...people: PersonRow[]) => peopleFacts(people, TODAY);
const list = (people: PersonRow[], more: Partial<People> = {}) => {
  const lines = peopleLines({
    facts: facts(...people), numbers: { wrong: [], twice: [], missing: [] }, managersNotJoined: null, contact: { name: 'Meena', former: null }, notice: null, wholeAadhaar: { people: [], ofEverybody: true }, leaversWithLogin: [], ...more,
  });
  return Object.fromEntries(lines.map(({ key, state, count, text, to }) => [key, [state, count, text, to]]));
};
const nameOf = (people: { name: string }[]) => people.map(({ name }) => name);
const [asha, bala, chitra] = ['Asha', 'Bala', 'Chitra'].map((name) => ({ id: name.toLowerCase(), name }));

it.each([[null, '2027-05-13', false], [{ textTamil: null }, '2027-05-12', false], [{ textTamil: null }, '2027-05-13', true], [{ textTamil: 'உரை' }, '2027-05-13', false]])('the notice %j on %s', (notice, today, needs) => {
  expect(needsTamil(notice, day(today))).toBe(needs);
});

describe('who the setup list looks at', () => {
  it.each([
    ['works here', {}, true],
    ['starts later', { joiningDate: day('2027-01-04') }, true],
    ['has their last day today', { status: 'ON_NOTICE', exitDate: TODAY }, true],
    ['left yesterday', { status: 'EXITED', isActive: false, exitDate: day('2026-12-23') }, false],
    ['is marked as working after their last day', { exitDate: day('2026-12-23') }, false],
    ['left, and nobody knows when', { status: 'EXITED' }, false],
    ['is archived', { isActive: false }, false],
  ] as [string, Partial<PersonRow>, boolean][])('somebody who %s', (_, more, works) => {
    expect(facts(person('Asha', { ...more, dateOfBirth: null })).withoutBirthDate).toHaveLength(works ? 1 : 0);
  });

  it('a last day in the past counts while the person is marked as working', () => {
    expect(nameOf(facts(person('Bala', { exitDate: day('2026-12-23') }), person('Asha', { status: 'ON_NOTICE', exitDate: day('2026-12-01') }), person('Chitra', { status: 'EXITED', exitDate: day('2026-12-01') }), person('Devi', { exitDate: TODAY })).pastLastDay)).toEqual(['Asha', 'Bala']);
  });

  it('the legal group is the one of today, and of the first day for somebody who starts later', () => {
    const jobLines = [{ validFrom: null, legalGroup: null }, { validFrom: day('2027-01-04'), legalGroup: 'WORKER' }];
    expect(facts(person('Asha', { jobLines })).withoutFacts).toEqual({ people: [asha], facts: ['legal group'] });
    expect(facts(person('Asha', { jobLines, joiningDate: day('2027-01-04') })).withoutFacts.people).toEqual([]);
  });

  it('managers: gone, missing and in a circle', () => {
    const gone = facts(person('Asha', { reportsToId: 'bala' }), person('Bala', { status: 'EXITED', exitDate: day('2026-12-01') }), person('Chitra', { reportsToId: 'asha' }));
    expect(gone).toMatchObject({ managersLeft: { managers: [bala], people: [asha] }, circles: [], withoutManager: [], managers: [asha] });
    // Somebody outside the circle who reports into it is not a part of it.
    expect(facts(person('Asha', { reportsToId: 'bala' }), person('Bala', { reportsToId: 'chitra' }), person('Chitra', { reportsToId: 'bala' })).circles).toEqual([[bala, chitra]]);
    expect(facts(person('Asha', { reportsToId: 'asha' }), person('Bala', { reportsToId: 'chitra' }), person('Chitra', { reportsToId: 'bala' })).circles).toEqual([[asha], [bala, chitra]]);
    const chain = Array.from({ length: 2000 }, (_, at) => person(`P${at}`, { reportsToId: at ? `p${at - 1}` : null }));
    expect(facts(...chain)).toMatchObject({ circles: [], withoutManager: [{ id: 'p0' }] });
  });
});

describe('the lines about people', () => {
  it('names up to three', () => {
    const four = [asha, bala, chitra, { id: 'd', name: 'Devi' }];
    expect([1, 2, 3, 4].map((count) => names(four.slice(0, count)))).toEqual(['Asha', 'Asha and Bala', 'Asha, Bala and Chitra', 'Asha, Bala and 2 more']);
  });

  it('with nobody only that is missing; with everything entered nothing is', () => {
    expect(list([]).employees).toEqual(['MISSING', 0, 'Nobody works here yet.', '/hr/employees']);
    const lines = list([person('Asha', { reportsToId: 'bala' }), person('Bala', { reportsToId: 'chitra' }), person('Chitra')]);
    expect(lines.employees).toEqual(['DONE', 3, '3 people work here.', '/hr/employees']);
    expect(Object.entries(lines).filter(([, [state]]) => state !== 'DONE')).toEqual([['managers', ['LOOK', 1, 'Chitra has no manager. HR decides about their requests.', '/hr/employees/chitra?tab=job']]]);
    expect(Object.keys(lines)).toEqual(['employees', 'joiningDay', 'lastDay', 'birthDate', 'registerFacts', 'mobileNumbers', 'managers', 'contactPerson', 'fullAadhaar', 'leaverLogins']);
  });

  it('leads to the only person it is about, and to the list for more', () => {
    expect(list([person('Asha', { joiningDate: null, gender: ' ', designation: null })])).toMatchObject({
      joiningDay: ['MISSING', 1, 'Asha has no joining day.', '/hr/employees/asha?tab=job'],
      registerFacts: ['LOOK', 1, 'Asha has no gender or no designation.', '/hr/employees/asha/edit'],
    });
    // These two are entered with the job, not in the form.
    expect(list([person('Asha', { designation: null, jobLines: [] })]).registerFacts).toEqual(['LOOK', 1, 'Asha has no designation or no legal group.', '/hr/employees/asha?tab=job']);
    expect(list([person('Bala', { dateOfBirth: null }), person('Asha', { dateOfBirth: null })]).birthDate).toEqual(['MISSING', 2, 'Asha and Bala have no date of birth.', '/hr/employees']);
    expect(list([person('Asha', { exitDate: day('2026-12-01') })]).lastDay).toEqual(['MISSING', 1, 'Asha has a last day in the past, but is still marked as working.', '/hr/employees/asha?tab=job']);
  });

  it('a wrong number is missing, none at all is worth a look', () => {
    expect(list([], { numbers: { wrong: [], twice: [], missing: [asha] } }).mobileNumbers).toEqual(['LOOK', 1, 'Asha has no mobile number and cannot be invited to the phone app.', '/hr/employees/asha/edit']);
    expect(list([], { numbers: { wrong: [chitra], twice: [asha, bala], missing: [] } }).mobileNumbers)
      .toEqual(['MISSING', 3, 'Chitra has a number that is not an Indian mobile number. Asha and Bala have a number that somebody else has too.', '/hr/employees']);
  });

  it('a manager who left, and a circle', () => {
    const left = person('Bala', { status: 'EXITED', exitDate: day('2026-12-01') });
    expect(list([person('Asha', { reportsToId: 'bala' }), left]).managers).toEqual(['MISSING', 1, 'Bala does not work here any more and still leads 1 person.', '/hr/employees/asha?tab=job']);
    expect(list([person('Asha', { reportsToId: 'bala' }), person('Bala', { reportsToId: 'asha' })]).managers).toEqual(['MISSING', 2, 'Asha and Bala report to each other in a circle.', '/hr/employees']);
    expect(list([person('Asha', { reportsToId: 'bala' }), person('Bala', { reportsToId: 'asha' }), person('Chitra', { reportsToId: 'devi' }), person('Devi', { reportsToId: 'chitra' })]).managers)
      .toEqual(['MISSING', 4, 'Asha and Bala report to each other in a circle. Chitra and Devi report to each other in a circle.', '/hr/employees']);
    expect(list([person('Asha', { reportsToId: 'asha' })]).managers).toEqual(['MISSING', 1, 'Asha is entered as their own manager.', '/hr/employees/asha?tab=job']);
  });

  it('the person who stands for HR', () => {
    expect(list([]).contactPerson).toEqual(['DONE', 0, 'Meena stands for HR.', '/hr/settings/company']);
    expect(list([], { contact: { name: null, former: null } }).contactPerson).toEqual(['MISSING', 1, 'Nobody is named. Until you name somebody, it is the Owner.', '/hr/settings/company']);
    expect(list([], { contact: { name: null, former: 'Ravi' } }).contactPerson).toEqual(['MISSING', 1, 'Ravi no longer works for HR. Until you name somebody, it is the Owner.', '/hr/settings/company']);
  });

  it('the privacy notice only where it is switched on', () => {
    const notice = { isInForce: true, needsTamil: false, unread: [], withoutYes: [] };
    const line = (more: object) => list([], { notice: { ...notice, ...more } }).privacyNotice;
    const page = '/hr/settings/privacy-notice';
    expect(line({})).toEqual(['DONE', 0, 'Everybody has answered it.', page]);
    expect(line({ isInForce: false, needsTamil: false })).toEqual(['MISSING', 1, 'No version is in force.', page]);
    expect(line({ needsTamil: true, unread: [asha] })).toEqual(['MISSING', 1, 'The version in force has no Tamil text.', page]);
    // One person in both sentences counts once.
    expect(line({ unread: [asha, bala], withoutYes: [asha] })).toEqual(['LOOK', 2, 'Asha and Bala have not read it yet. Asha has a bank account here without having said yes to it.', `${page}?view=Who+has+read+it`]);
  });

  it('leaves out what nobody can say, and never calls it done', () => {
    expect(list([], { wholeAadhaar: null })).not.toHaveProperty('fullAadhaar');
    expect(list([], { wholeAadhaar: { people: [asha], ofEverybody: true } }).fullAadhaar).toEqual(['LOOK', 1, 'A full Aadhaar number is still saved for Asha.', '/hr/employees/asha']);
    // Some of them may have left, and the list shows only who works here.
    expect(list([], { wholeAadhaar: { people: [asha, bala], ofEverybody: true } }).fullAadhaar).toEqual(['LOOK', 2, 'A full Aadhaar number is still saved for Asha and Bala.', '/hr/employees?rows=all']);
    expect(list([]).fullAadhaar).toEqual(['DONE', 0, 'None is saved.', '/hr/employees']);
    // The same words whether or not one of the hidden people has such a number.
    expect(list([], { wholeAadhaar: { people: [], ofEverybody: false } }).fullAadhaar).toEqual(['DONE', 0, 'None is saved for the people whose numbers you may see.', '/hr/employees']);
    expect(list([], { managersNotJoined: [asha] }).managersInApp).toEqual(['LOOK', 1, 'Asha has not joined yet.', '/hr/employees/asha?tab=login']);
  });

  it('paid logins of people who left', () => {
    expect(list([], { leaversWithLogin: [asha] }).leaverLogins).toEqual(['LOOK', 1, 'Asha has left, and their paid login is still open. The Owner or an Admin closes it on the Users page.', '/hr/employees/asha']);
    expect(list([], { leaversWithLogin: [asha, bala] }).leaverLogins).toEqual(['LOOK', 2, 'Asha and Bala have left, and their paid logins are still open. The Owner or an Admin closes them on the Users page.', '/hr/employees?rows=all']);
  });
});

describe('the lines about attendance', () => {
  const [anna, nagar] = [{ id: 'a', name: 'Anna Nagar' }, { id: 't', name: 'T. Nagar' }];
  const ready: Attendance = { withoutLocation: [], shifts: 3, withoutUsualShift: [], holidays: { allowed: { national: 4, festival: 5 }, year: 2026, short: [], nextShort: [] }, firstDay: { hasAny: true, without: [] } };
  const lines = (more: Partial<Attendance> = {}) => Object.fromEntries(attendanceLines({ ...ready, ...more }).map(({ key, state, count, text }) => [key, [state, count, text]]));
  const linkOf = (more: object) => attendanceLines({ ...ready, holidays: { ...ready.holidays, ...more } }).find(({ key }) => key === 'holidays')!.to;

  it('are done when everything is there', () => {
    expect(lines()).toEqual({
      shopLocations: ['DONE', 0, 'Every shop with staff has one.'], shifts: ['DONE', 3, '3 shifts.'], usualShift: ['DONE', 0, 'Everybody has one.'],
      holidays: ['DONE', 0, 'Every shop has 4 national and 5 festival holidays.'], firstDay: ['DONE', 0, 'Every shop has one.'],
    });
  });

  it('say what is missing', () => {
    expect(lines({ withoutLocation: [nagar], shifts: 0, withoutUsualShift: [asha, bala] })).toMatchObject({
      shopLocations: ['MISSING', 1, 'T. Nagar has no location.'], shifts: ['MISSING', 0, 'There is none.'], usualShift: ['MISSING', 2, 'Asha and Bala have none.'],
    });
  });

  it('holidays: this year is missing, the next is worth a look', () => {
    const holidays = (more: object) => lines({ holidays: { ...ready.holidays, ...more } }).holidays;
    expect(holidays({ short: [nagar], nextShort: [anna, nagar] })).toEqual(['MISSING', 1, 'T. Nagar has fewer than 4 national or 5 festival holidays in 2026.']);
    expect(holidays({ nextShort: [anna, nagar] })).toEqual(['LOOK', 2, 'Anna Nagar and T. Nagar have fewer than 4 national or 5 festival holidays in 2027.']);
    expect([linkOf({}), linkOf({ short: [nagar], nextShort: [nagar] }), linkOf({ nextShort: [nagar] })]).toEqual(['/hr/roster/holidays', '/hr/roster/holidays', '/hr/roster/holidays?year=2027']);
  });

  it('the first day: one shop is enough to start', () => {
    expect(lines({ firstDay: { hasAny: false, without: [anna, nagar] } }).firstDay).toEqual(['MISSING', 2, 'No shop has one yet.']);
    expect(lines({ firstDay: { hasAny: true, without: [nagar] } }).firstDay).toEqual(['LOOK', 1, 'T. Nagar has none yet.']);
    expect(lines({ firstDay: { hasAny: false, without: [] } }).firstDay[0]).toBe('MISSING');
  });
});

it('the line about leave: its first day, and then who has no opening balance', () => {
  const line = { key: 'openingBalances', group: 'LEAVE' };
  expect(leaveLines(null)).toEqual([{ ...line, state: 'MISSING', count: 0, text: 'Leave has no first day yet.', to: '/hr/settings/leave' }]);
  expect(leaveLines([asha, bala])).toEqual([{ ...line, state: 'MISSING', count: 2, text: 'Asha and Bala have no opening balance.', to: '/hr/leave/balances/import' }]);
  expect(leaveLines([asha])).toEqual([{ ...line, state: 'MISSING', count: 1, text: 'Asha has no opening balance.', to: '/hr/leave/balances?open=asha' }]);
  expect(leaveLines([])).toEqual([{ ...line, state: 'DONE', count: 0, text: 'Everybody has one.', to: '/hr/leave/balances' }]);
});
