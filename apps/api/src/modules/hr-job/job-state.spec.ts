import { parseDay } from '../payroll/pay-lines';
import { changeDays, factsOn, newIn, withChange, type JobChange, type Lines } from './job-lines';
import { begun, edited, personDay, settled, statusByClock, upToDate, withLastDay, type JobState, type Person } from './job-state';

const day = parseDay;
const TODAY = day('2026-12-24');
const NOW = new Date('2026-12-24T09:30:00Z');
const MEENA = { id: 'meena', now: NOW };
const PRIYA: Person = {
  id: 'priya', companyId: 'shop', name: 'Priya', userId: null, shopId: 'main', departmentId: 'sales', designation: 'Cashier', reportsToId: 'ravi', employmentType: 'FULL_TIME',
  joiningDate: day('2024-01-01'), exitDate: null, status: 'ACTIVE', isActive: true, dateOfBirth: null, jobVersion: 1,
};
const start = (person: Partial<Person> = {}) => begun({ ...PRIYA, ...person }, MEENA);
/** As HR enters it on the page of the job. */
const change = (state: JobState, from: string, what: JobChange) =>
  settled({ ...state, lines: withChange(state.lines, day(from), newIn(state.lines, day(from), what), { reason: 'Because', enteredById: 'meena', enteredAt: NOW }) }, TODAY);
/** As the employee form saves it. */
const edit = (state: JobState, what: Partial<Person>) => edited(state, { ...state.person, ...what }, TODAY, MEENA);
const later = (state: JobState, on = '2026-12-24') => upToDate(state, day(on), NOW);
const days = (lines: Lines) => changeDays(lines).map((one) => one.toISOString().slice(0, 10));

describe('the record of the person', () => {
  it('keeps the second of two changes of one day, and the first one when it was changed back', () => {
    const twice = change(change(start(), '2026-12-24', { designation: 'Senior cashier', shopId: 'second' }), '2026-12-24', { designation: 'Head cashier', shopId: 'third' });
    expect(later(twice).person).toMatchObject({ designation: 'Head cashier', shopId: 'third' });
    expect(later(change(twice, '2026-12-24', { designation: 'Cashier', shopId: 'main' })).person).toEqual(PRIYA);
  });

  it('gets a coming change on its day and not before', () => {
    const coming = change(start(), '2027-01-15', { shopId: 'second', departmentId: 'accounts' });
    expect(later(coming)).toEqual(coming);
    expect(coming.person).toEqual(PRIYA);
    expect(later(coming, '2027-01-15').person).toEqual({ ...PRIYA, shopId: 'second', departmentId: 'accounts' });
  });

  it('counts where an older server changed it, from the person’s day on and without a name', () => {
    const coming = change(start(), '2027-01-15', { departmentId: 'accounts' });
    const state = later({ ...coming, person: { ...coming.person, designation: 'Senior cashier', shopId: 'second' } });
    expect(days(state.lines)).toEqual(['2026-12-24', '2027-01-15']);
    expect(state.lines.jobs[1]).toMatchObject({ designation: 'Senior cashier', ownFields: ['designation'], reason: null, enteredById: null, enteredAt: null, applied: true });
    expect(factsOn(state.lines, day('2027-01-15'))).toMatchObject({ designation: 'Senior cashier', departmentId: 'accounts', shopId: 'second' });
    expect(later(state)).toEqual(state);
  });

  it('gets the change of an older server and a line of today at once', () => {
    const coming = change(start(), '2027-01-15', { shopId: 'second' });
    const state = later({ ...coming, person: { ...coming.person, designation: 'Senior cashier' } }, '2027-01-15');
    expect(state.person).toMatchObject({ designation: 'Senior cashier', shopId: 'second' });
  });

  it('starts the lines of somebody without any', () => {
    expect(later({ person: PRIYA, lines: { jobs: [], shops: [] }, lastDay: null })).toEqual(start());
  });

  it('is of today, of the joining day before it, and of the last day of somebody who has left', () => {
    const [joins, left] = [day('2027-01-15'), day('2026-11-30')];
    expect(personDay(PRIYA, TODAY)).toEqual(TODAY);
    expect(personDay({ ...PRIYA, joiningDate: joins }, TODAY)).toEqual(joins);
    expect(personDay({ ...PRIYA, exitDate: left, status: 'EXITED' }, TODAY)).toEqual(left);
    expect(personDay({ ...PRIYA, exitDate: left, isActive: false }, TODAY)).toEqual(left);
    expect(personDay({ ...PRIYA, exitDate: left, status: 'ON_NOTICE' }, TODAY)).toEqual(TODAY);
    expect(personDay({ ...PRIYA, exitDate: TODAY, status: 'ON_NOTICE' }, TODAY)).toEqual(TODAY);
    expect(personDay({ ...PRIYA, exitDate: left }, TODAY)).toEqual(TODAY);
    expect(personDay({ ...PRIYA, isActive: false }, TODAY)).toEqual(TODAY);
  });
});

describe('the employee form', () => {
  it('keeps a coming change when something else is saved', () => {
    const coming = change(start(), '2027-01-15', { shopId: 'second', departmentId: 'accounts' });
    expect(edit(coming, { name: 'Priya S' })).toEqual({ ...coming, person: { ...coming.person, name: 'Priya S' } });
  });

  it('enters a change from the person’s day on: today, the joining day, the last day', () => {
    const arun = edit(start({ joiningDate: day('2027-01-15') }), { departmentId: 'accounts' });
    expect([days(arun.lines), arun.person.departmentId]).toEqual([['2027-01-15'], 'accounts']);
    const kumar = edit(start({ exitDate: day('2026-11-30'), status: 'EXITED' }), { departmentId: 'accounts' });
    expect([days(kumar.lines), kumar.person.departmentId]).toEqual([['2026-11-30'], 'accounts']);
    const priya = edit(start(), { departmentId: 'accounts' });
    expect(priya.lines.jobs[1]).toMatchObject({ validFrom: TODAY, reason: null, enteredById: 'meena', enteredAt: NOW, applied: true });
    expect(priya.person.jobVersion).toBe(2);
  });

  it('keeps a change of somebody whose last day was over before the status said so', () => {
    const kumar = edit(edit(start({ exitDate: day('2026-11-30'), status: 'ON_NOTICE' }), { departmentId: 'accounts' }), { status: 'EXITED' });
    expect([days(kumar.lines), kumar.person.departmentId]).toEqual([['2026-11-30'], 'accounts']);
  });

  it('leaves today’s job to somebody who is put on notice with an old last day', () => {
    const worksOn = change(start({ exitDate: day('2026-11-30') }), '2026-12-10', { shopId: 'second' });
    const kumar = edit(later(worksOn), { status: 'ON_NOTICE' });
    expect([days(kumar.lines), kumar.person.shopId]).toEqual([['2026-12-10'], 'second']);
    // A change that would start before that one could not reach the record.
    const moved = edit(kumar, { departmentId: 'accounts', shopId: 'third' });
    expect([days(moved.lines), moved.person.departmentId, moved.person.shopId]).toEqual([['2026-12-10', '2026-12-24'], 'accounts', 'third']);
  });

  it('lets a line whose day has come win over the old value the form sends, but not over a new one', () => {
    const due = change(start(), '2027-01-15', { departmentId: 'accounts' });
    const on = (what: Partial<Person>) => edited(due, { ...due.person, ...what }, day('2027-01-15'), MEENA).person.departmentId;
    expect([on({ name: 'Priya S' }), on({ departmentId: 'stores' })]).toEqual(['accounts', 'stores']);
  });

  it('takes the change along to another joining day of the same edit', () => {
    const arun = edit(start({ joiningDate: day('2027-01-15') }), { departmentId: 'accounts', joiningDate: day('2027-01-20') });
    expect([days(arun.lines), arun.person.departmentId]).toEqual([['2027-01-20'], 'accounts']);
  });

  it('writes, replaces and clears the last day, and keeps the same one', () => {
    const leaving = edit(start(), { exitDate: day('2026-12-31') });
    expect(leaving.lastDay).toEqual({ day: day('2026-12-31'), kind: 'OTHER', reason: 'Entered on the old form', enteredById: 'meena', enteredAt: NOW, loginClosedAt: null });
    expect(edit(leaving, { status: 'EXITED' }).lastDay).toBe(leaving.lastDay);
    expect(edit(leaving, { exitDate: day('2027-01-31') }).lastDay?.day).toEqual(day('2027-01-31'));
    expect(edit(leaving, { exitDate: null }).lastDay).toBeNull();
  });
});

describe('the last day', () => {
  const entry = (on: string) => ({ day: day(on), kind: 'RESIGNED' as const, reason: null, enteredById: 'meena', enteredAt: NOW });
  const coming = change(start(), '2027-01-15', { departmentId: 'accounts' });

  it('sets the status and takes back what would start after it', () => {
    expect(withLastDay(coming, entry('2027-01-10'), TODAY)).toMatchObject({ person: { exitDate: day('2027-01-10'), status: 'ON_NOTICE' }, lines: { jobs: [{ validFrom: null }] } });
    expect(withLastDay(coming, entry('2026-12-24'), TODAY).person.status).toBe('ON_NOTICE');
    expect(withLastDay(coming, entry('2026-12-23'), TODAY).person.status).toBe('EXITED');
    expect(days(withLastDay(coming, entry('2027-01-15'), TODAY).lines)).toEqual(['2027-01-15']);
  });

  it('puts the record back to the job of the last day when a change had started after it', () => {
    const today = change(start(), '2026-12-24', { departmentId: 'accounts' });
    expect(withLastDay(today, entry('2026-12-10'), TODAY)).toMatchObject({ person: { departmentId: 'sales', status: 'EXITED' }, lines: { jobs: [{ validFrom: null }] } });
  });

  it('is gone when it is taken back, and the person works here again', () => {
    const left = withLastDay(start({ isActive: false }), entry('2026-12-10'), TODAY);
    expect(left.person).toMatchObject({ status: 'EXITED', isActive: false });
    expect(withLastDay(left, null, TODAY)).toMatchObject({ person: { exitDate: null, status: 'ACTIVE', isActive: true }, lastDay: null });
    expect(withLastDay(left, entry('2027-01-10'), TODAY).person).toMatchObject({ status: 'ON_NOTICE', isActive: true });
  });

  it('is put right after an older server changed or cleared it', () => {
    const leaving = withLastDay(start(), entry('2027-01-10'), TODAY);
    expect(later({ ...leaving, person: { ...leaving.person, exitDate: day('2027-01-12') } }).lastDay).toMatchObject({ day: day('2027-01-12'), kind: 'OTHER', enteredById: null });
    expect(later({ ...leaving, person: { ...leaving.person, exitDate: null } }).lastDay).toBeNull();
    expect(later(leaving).lastDay).toBe(leaving.lastDay);
  });

  it('moves the status by the clock, but never marks somebody as left who is active with an old one', () => {
    const status = (on: string | null, now: Person['status'], isActive = true) => statusByClock({ exitDate: on ? day(on) : null, status: now, isActive }, TODAY);
    expect(status('2026-12-24', 'ACTIVE')).toBe('ON_NOTICE');
    expect(status('2026-12-24', 'ON_NOTICE')).toBe('ON_NOTICE');
    expect(status('2026-12-23', 'ON_NOTICE')).toBe('EXITED');
    expect(status('2026-12-23', 'ACTIVE')).toBe('ACTIVE');
    expect(status(null, 'ON_NOTICE')).toBe('ON_NOTICE');
    expect(status('2026-12-24', 'ACTIVE', false)).toBe('ACTIVE');
    expect(status('2026-12-23', 'ON_NOTICE', false)).toBe('EXITED');
    expect(status('2026-12-24', 'ON_NOTICE', false)).toBe('ON_NOTICE');
  });
});
