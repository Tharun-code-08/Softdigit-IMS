import { describe, expect, it } from 'vitest';
import { firstOpenDay } from './dates';
import { jobLine as line, jobOf as job, leftOn as left } from './job-fixtures';
import { archiveEffects, dayOf, enteredBy, factText, isOpenDay, jobNowTitle, joiningDayEffects, lastDayEffects, lastDayTakenBackEffects, leaverDraftText, personsDay, under18Text, type KnownOfJob } from './job-text';
import type { EmployeeJob, LastDay, RunOfMonth } from './job-types';
import type { StaffLoginState } from './login-types';

const today = '2026-12-24';
const name = 'Priya Raman';
const run = (month: string, status: RunOfMonth['status'] = 'PAID'): RunOfMonth => ({ periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)), status });

const known: KnownOfJob = { name, today, job: job({ lines: [line(null, 'CURRENT')] }), login: 'NOT_INVITED', runs: [], isArchived: false, hasAttendance: true };
const WAGES = 'The last wages are due within two working days after the last day.';

describe('what a last day brings', () => {
  it('a day still to come', () => {
    expect(lastDayEffects('2026-12-31', known)).toEqual(['Priya Raman is on notice until then, and marked as left from Fri 1 Jan 2027.', WAGES]);
  });

  it('a day that is over', () => {
    expect(lastDayEffects('2026-12-20', known)).toEqual(['Priya Raman is marked as left at once.', WAGES]);
  });

  it('brings an archived record back as long as there are days to work', () => {
    const archived = { ...known, isArchived: true };
    expect(lastDayEffects('2026-12-31', archived)).toContain('The record leaves the archive.');
    expect(lastDayEffects('2026-12-20', archived)).not.toContain('The record leaves the archive.');
  });

  it('names the job changes that go, the earliest first, and the people without a manager', () => {
    const lines = [line('2027-02-01', 'COMING'), line('2027-01-10', 'COMING'), line(null, 'CURRENT')];
    const team = [{ id: 'a', name: 'Arun' }, { id: 'b', name: 'Banu' }];
    expect(lastDayEffects('2026-12-31', { ...known, job: job({ lines, leads: team }) }).slice(1, 3)).toEqual([
      'The job changes from Sun 10 Jan 2027 and from Mon 1 Feb 2027 are taken back.', '2 people report to Priya Raman. Choose another manager for them.',
    ]);
    expect(lastDayEffects('2027-01-31', { ...known, job: job({ lines, leads: team.slice(1) }) }).slice(1, 3)).toEqual([
      'The job change from Mon 1 Feb 2027 is taken back.', '1 person reports to Priya Raman. Choose another manager for them.',
    ]);
  });

  describe('the login of the phone app', () => {
    const login = (day: string, state: StaffLoginState | undefined, lastDay: LastDay | null = null) =>
      lastDayEffects(day, { ...known, login: state, job: job({ lines: [line(null, 'CURRENT')], lastDay }) }).slice(1, -1);

    it('closes in two steps', () => {
      expect(login('2026-12-31', 'JOINED')).toEqual([
        'Payslips and requests in the phone app close on Fri 1 Jan 2027.', 'Check-ins that wait on the phone are taken until the end of Sat 2 Jan 2027. Then the login is closed.',
      ]);
    });
    it('has its two days from today on when the day is entered late', () => {
      expect(login('2026-12-10', 'JOINED')).toEqual([
        'Payslips and requests in the phone app close at once.', 'Check-ins that wait on the phone are taken until the end of Sat 26 Dec 2026. Then the login is closed.',
      ]);
    });
    it('an invitation is cancelled', () => expect(login('2026-12-31', 'INVITED')).toEqual(['The invitation to the phone app is cancelled after Sat 2 Jan 2027.']));
    it.each(['NOT_INVITED', 'EXPIRED', 'BLOCKED'] as const)('nothing changes for one that is %s', (state) => expect(login('2026-12-31', state)).toEqual([]));
    it('a paid login stays open', () => expect(login('2026-12-31', 'OTHER_LOGIN')).toEqual(['Priya Raman has a paid login. It stays open until somebody closes it on the Users page.']));
    it('says both while it is not known whether there is one', () => {
      expect(login('2026-12-31', undefined)).toEqual(['If Priya Raman joined the phone app by invitation: payslips and requests close on Fri 1 Jan 2027, and check-ins that wait on the phone are taken until the end of Sat 2 Jan 2027. Then the login is closed.']);
    });
    it('one that was closed opens again for another last day only', () => {
      const closed = left('2026-12-10', { loginClosedAt: '2026-12-13T00:10:00.000Z' });
      expect(login('2026-12-10', 'BLOCKED', closed)).toEqual([]);
      expect(login('2026-12-31', 'BLOCKED', closed)[0]).toBe('The login of the phone app opens again.');
      expect(login('2026-12-20', 'BLOCKED', closed)[0]).toBe('The login of the phone app opens again, but only for check-ins that wait on the phone, until the end of Sat 26 Dec 2026.');
    });
  });

  describe('a login that works only for HR', () => {
    const forHr = (hrLogin: EmployeeJob['hrLogin'] = 'OPEN', lastDay: LastDay | null = null): KnownOfJob => ({ ...known, job: job({ lines: [line(null, 'CURRENT')], hrLogin, lastDay }) });
    const texts = (day: string, more: Partial<KnownOfJob> = {}) => lastDayEffects(day, { ...forHr(), ...more }).filter((text) => /HR pages|login/.test(text));
    const closed = forHr('CLOSED', left('2026-12-10', { loginClosedAt: '2026-12-13T00:10:00.000Z' }));

    it('closes with the last day, whatever the state of the phone app says', () => {
      expect(texts('2026-12-31')).toEqual(['The HR pages close on Fri 1 Jan 2027 for Priya Raman.']);
      expect(texts('2026-12-20')).toEqual(['The HR pages close at once for Priya Raman.']);
      expect(texts('2026-12-31', { login: 'OTHER_LOGIN' })).toEqual(['The HR pages close on Fri 1 Jan 2027 for Priya Raman.']);
      expect(archiveEffects(forHr())).toEqual(['The HR pages close on Fri 25 Dec 2026 for Priya Raman.']);
    });
    it('that was closed opens again with a later last day, or without one', () => {
      const opens = 'The HR pages open again for Priya Raman.';
      expect(texts('2026-12-31', closed)).toEqual([opens, 'The HR pages close on Fri 1 Jan 2027 for Priya Raman.']);
      expect([texts('2026-12-10', closed), texts('2026-12-20', closed)]).toEqual([[], []]);
      expect(lastDayTakenBackEffects(closed).slice(0, 2)).toEqual(['Priya Raman goes on working here.', opens]);
      // Left without a last day.
      expect(lastDayTakenBackEffects(forHr('CLOSED'))).toEqual(['Priya Raman goes on working here.', opens]);
      expect(lastDayTakenBackEffects(forHr())).toEqual(['Priya Raman goes on working here.']);
    });
  });

  describe('months that are paid', () => {
    const runs = [run('2026-12', 'DRAFT'), run('2026-11'), run('2026-10'), run('2026-09')];
    const paid = (texts: string[]) => texts.filter((text) => text.includes('paid'));

    it('names those after a first last day', () => {
      expect(paid(lastDayEffects('2026-11-15', { ...known, runs }))).toEqual(['November 2026 is already paid. Pay is not corrected by itself.']);
      expect(paid(lastDayEffects('2026-10-20', { ...known, runs }))).toEqual(['October 2026 and November 2026 are already paid. Pay is not corrected by itself.']);
      // The whole of November was worked.
      expect(paid(lastDayEffects('2026-11-30', { ...known, runs }))).toEqual([]);
    });
    it('names those between the old and the new day', () => {
      const moved = job({ lastDay: left('2026-09-30') });
      expect(paid(lastDayEffects('2026-10-31', { ...known, runs, job: moved }))).toEqual(['October 2026 is already paid. Pay is not corrected by itself.']);
      expect(paid(lastDayEffects('2026-09-30', { ...known, runs, job: moved }))).toEqual([]);
    });
    it('names those after a day that is taken back, and says what does not come back', () => {
      expect(lastDayTakenBackEffects({ ...known, runs, login: 'BLOCKED', isArchived: true, job: job({ lastDay: left('2026-10-31', { loginClosedAt: '2026-11-02T19:00:00.000Z' }) }) })).toEqual([
        'Priya Raman goes on working here.', 'The record leaves the archive.', 'The login of the phone app opens again. It was closed on Tue 3 Nov 2026.',
        'Job changes that were taken back because of the last day have to be entered again.', 'November 2026 is already paid. Pay is not corrected by itself.',
      ]);
    });
    it('names those that a joining day changes', () => {
      expect(joiningDayEffects('2026-11-16', { ...known, runs, job: job({ joiningDay: '2026-10-01', lines: [line(null, 'CURRENT')] }) })).toEqual(['October 2026 and November 2026 are already paid. Pay is not corrected by itself.']);
      expect(joiningDayEffects('2026-10-01', { ...known, runs, job: job({ joiningDay: null }) })).toEqual(['September 2026 is already paid. Pay is not corrected by itself.']);
    });
    it('does not name them to somebody who may not see payroll', () => {
      expect(paid(lastDayEffects('2026-12-20', { ...known, runs: undefined }))).toEqual(['If a month that this changes is already paid, that pay is not corrected by itself.']);
      // No later month can be paid yet.
      expect(paid(lastDayEffects('2026-12-31', { ...known, runs: undefined }))).toEqual([]);
    });
  });
});

describe('what taking back a last day brings', () => {
  it('promises no login that was reset since', () => {
    const closed = job({ lastDay: left('2026-12-10', { loginClosedAt: '2026-12-13T00:10:00.000Z' }) });
    const opens = (login: StaffLoginState | undefined) => lastDayTakenBackEffects({ ...known, job: closed, login }).some((text) => text.includes('opens again'));
    expect([opens('BLOCKED'), opens(undefined), opens('NOT_INVITED')]).toEqual([true, true, false]);
  });
  it('is only that somebody works on, for one who has no last day', () => {
    const effects = (login: StaffLoginState) => lastDayTakenBackEffects({ ...known, login });
    expect([effects('NOT_INVITED'), effects('JOINED')]).toEqual([['Priya Raman goes on working here.'], ['Priya Raman goes on working here.']]);
    expect(effects('BLOCKED')).toEqual(['Priya Raman goes on working here.', 'If the login of the phone app was closed because this person had left, it opens again.']);
  });
});

describe('what goes with a record that is archived', () => {
  const lines = [line('2027-02-01', 'COMING'), line(null, 'CURRENT')];
  it('the changes to come and the login, with today as the last day', () => {
    expect(archiveEffects({ ...known, login: 'JOINED', job: job({ lines }) })).toEqual([
      'The job change from Mon 1 Feb 2027 is taken back.',
      'Payslips and requests in the phone app close on Fri 25 Dec 2026.', 'Check-ins that wait on the phone are taken until the end of Sat 26 Dec 2026. Then the login is closed.',
    ]);
    expect(archiveEffects({ ...known, job: job({ lines: [line(null, 'CURRENT')] }) })).toEqual([]);
  });
  it('at once after an old last day', () => {
    expect(archiveEffects({ ...known, login: 'JOINED', job: job({ lines, lastDay: left('2026-11-30') }) })).toEqual(['The job change from Mon 1 Feb 2027 is taken back.', 'The login of the phone app is closed.']);
    expect(archiveEffects({ ...known, login: 'INVITED', job: job({ lines: [line(null, 'CURRENT')], lastDay: left('2026-11-30') }) })).toEqual(['The invitation to the phone app is cancelled.']);
  });
  it('two days after the entry of a last day that was entered late', () => {
    const effects = (login: StaffLoginState, more: Partial<LastDay> = {}) =>
      archiveEffects({ ...known, login, job: job({ lines: [line(null, 'CURRENT')], lastDay: left('2026-12-19', { at: '2026-12-23T06:00:00.000Z', ...more }) }) });
    expect(effects('JOINED')).toEqual(['Payslips and requests in the phone app close at once.', 'Check-ins that wait on the phone are taken until the end of Fri 25 Dec 2026. Then the login is closed.']);
    expect(effects('INVITED')).toEqual(['The invitation to the phone app is cancelled after Fri 25 Dec 2026.']);
    // The server took it over by itself.
    expect(effects('JOINED', { by: null })).toEqual(['The login of the phone app is closed.']);
  });
});

describe('another joining day', () => {
  const since = job({ joiningDay: '2026-04-01' });

  it('takes a job change along that starts on it', () => {
    expect(joiningDayEffects('2026-04-15', { ...known, job: since })).toEqual(['The job change from Wed 1 Apr 2026 moves with it.']);
    expect(joiningDayEffects('2026-04-01', { ...known, job: since })).toEqual([]);
  });

  it('leaves it with another change on the way or on the new day, as the server does', () => {
    const two = job({ joiningDay: '2026-04-01', lines: [line('2026-04-01', 'CURRENT'), line('2026-03-10', 'PAST'), line(null, 'PAST')] });
    expect(joiningDayEffects('2026-03-01', { ...known, job: two })).toEqual([]);
    expect(joiningDayEffects('2026-03-10', { ...known, job: two })).toEqual([]);
    expect(joiningDayEffects('2026-03-11', { ...known, job: two })).toEqual(['The job change from Wed 1 Apr 2026 moves with it.']);
  });

  it('warns of somebody who is under 18 on it', () => {
    const under18 = (day: string, more: Partial<KnownOfJob> = {}) => joiningDayEffects(day, { ...known, ...more }, '2008-06-15T00:00:00.000Z');
    expect(under18('2026-06-14')).toEqual(['This person is under 18 on Sun 14 Jun 2026. HR always marks their days until the 18th birthday.']);
    expect(under18('2026-06-14', { hasAttendance: false })).toEqual(['This person is under 18 on Sun 14 Jun 2026.']);
    expect(under18('2026-06-15')).toEqual([]);
  });
});

it('knows who is under 18 as the server does', () => {
  expect(under18Text('2008-02-29', '2026-02-28', false)).toBe('This person is under 18 on Sat 28 Feb 2026.');
  expect(under18Text('2008-02-29', '2026-03-01', false)).toBeNull();
  expect(under18Text(null, '2026-03-01', true)).toBeNull();
});

it('knows the days that are open, and the day that counts as today', () => {
  expect(firstOpenDay('2027-01-05')).toBe('2026-12-01');
  expect(['2026-10-31', '2026-11-01', '2027-12-24', '2027-12-25', '0002-01-01'].map((day) => isOpenDay(day, today))).toEqual([false, true, true, false, false]);
  expect(personsDay(job(), today)).toBe(today);
  expect(personsDay(job({ joiningDay: '2027-01-15' }), today)).toBe('2027-01-15');
  expect(personsDay(job({ lastDay: left('2026-11-30') }), today)).toBe('2026-11-30');
});

it('the draft of a leaver run goes with the last day it was made for', () => {
  const leaver = (status: RunOfMonth['status'], more: Partial<RunOfMonth> = {}): RunOfMonth => ({ ...run('2026-12', status), type: 'LEAVER', lastDay: '2026-12-10', people: [{ id: 'e1', name }], ...more });
  const text = (runs: RunOfMonth[] | undefined) => leaverDraftText(runs, 'e1', '2026-12-10');
  expect(text([leaver('DRAFT')])).toEqual(['The draft of the leaver run is deleted, with what was typed for it. Start another one afterwards.']);
  expect(text([leaver('DRAFT'), leaver('REVIEW')])).toEqual(['There is a leaver run for this day that is no draft. It has to go back to draft first.']);
  expect([text([leaver('PAID')]), text([leaver('DRAFT', { lastDay: '2026-12-11' })]), text([leaver('DRAFT', { people: [] })]), text(undefined), leaverDraftText([leaver('DRAFT')], 'e1', undefined)]).toEqual([[], [], [], [], []]);
});

it('says what a job is, whose it is now, and who entered it', () => {
  const facts = line(null, 'CURRENT', { shop: { id: 's1', name: 'Main shop' }, legalGroup: 'TRAVELLING', designation: '' });
  expect((['shop', 'department', 'designation', 'manager', 'employmentType', 'legalGroup', 'apprentice'] as const).map((field) => factText(field, facts))).toEqual(['Main shop', 'None', 'None', 'None', 'Full time', 'Mainly travelling', 'No']);
  expect(jobNowTitle(job(), today, false)).toBe('Job today');
  expect(jobNowTitle(job({ joiningDay: '2027-01-15' }), today, false)).toBe('Job on the joining day');
  expect([jobNowTitle(job({ lastDay: left('2026-11-30') }), today, true), jobNowTitle(job({ lastDay: left(today) }), today, true)]).toEqual(['Job on the last day', 'Job today']);
  // A moment belongs to the day of the company.
  expect(dayOf('2026-12-21T19:30:00.000Z')).toBe('2026-12-22');
  expect(enteredBy('Meena', '2026-12-21T19:30:00.000Z')).toBe('Entered by Meena on Tue 22 Dec 2026');
});
