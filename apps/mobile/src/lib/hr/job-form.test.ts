import { describe, expect, it } from 'vitest';
import { jobLine, jobOf, leftOn } from './job-fixtures';
import { jobChanges, jobFormOf, jobProblems, joiningDayProblems, laterChanges, lastDayFormOf, lastDayNeedsReason, lastDayProblems, shownJob } from './job-form';

const today = '2026-12-24';
const firstDay = '2026-11-01';
const main = { id: 's1', name: 'Main shop' };
const meera = { id: 'm1', name: 'Meera', employeeCode: 'EMP-00009' };
const job = jobOf({ lines: [jobLine('2027-02-01', 'COMING', { designation: 'Lead' }), jobLine('2026-04-01', 'CURRENT', { shop: main, manager: meera, designation: ' Cashier ' }), jobLine(null, 'PAST', { designation: 'Trainee' })] });
const form = jobFormOf(job, today);

describe('a change of the job', () => {
  it('starts today, or on the joining day of somebody who is still to come', () => {
    expect(form.from).toBe(today);
    expect(jobFormOf(jobOf({ joiningDay: '2027-01-15' }), today).from).toBe('2027-01-15');
    expect(jobChanges(form)).toEqual({});
  });

  it('sends only what is different from the chosen day on', () => {
    expect(jobChanges({ ...form, designation: 'Cashier ', shopId: 's1' })).toEqual({});
    expect(jobChanges({ ...form, designation: '', shopId: null, manager: null, apprentice: true, legalGroup: 'WORKER' })).toEqual({ designation: null, shopId: null, managerId: null, apprentice: true, legalGroup: 'WORKER' });
    expect(jobChanges({ ...form, manager: { ...meera, name: 'Meera Iyer' } })).toEqual({});
  });

  it('shows what holds on another day, under what was touched', () => {
    expect(shownJob({ ...form, from: '2026-03-01' })).toMatchObject({ designation: 'Trainee', shopId: null });
    expect(shownJob({ ...form, from: '2027-02-10', shopId: 's2' })).toMatchObject({ designation: 'Lead', shopId: 's2' });
    // The same words are a change on one day and none on another.
    expect([jobChanges({ ...form, designation: 'Lead' }), jobChanges({ ...form, from: '2027-02-10', designation: 'Lead' })]).toEqual([{ designation: 'Lead' }, {}]);
  });

  it('names what is entered already for later', () => {
    expect(laterChanges(form)).toEqual(['Mon 1 Feb 2027']);
    expect(laterChanges({ ...form, from: '2026-03-01' })).toEqual(['Wed 1 Apr 2026', 'Mon 1 Feb 2027']);
  });

  it('needs a reason and a day that is still open', () => {
    expect(jobProblems({ from: '2026-10-31', reason: ' ' }, firstDay)).toEqual({ from: 'Choose Sun 1 Nov 2026 or later.', reason: 'Write why. The reason stands in the job history.' });
    expect(jobProblems({ from: '2026-11-01', reason: 'Promoted' }, firstDay)).toEqual({});
    // October still waits to be closed.
    expect(jobProblems({ from: '2026-10-31', reason: 'Promoted' }, '2026-10-01')).toEqual({});
  });
});

describe('a last day', () => {
  const empty = lastDayFormOf(jobOf());

  it('needs a day and how the job ends, and for some of these a reason', () => {
    expect(lastDayProblems(empty, firstDay)).toEqual({ day: 'Choose the last working day.', kind: 'Choose how the job ends.' });
    expect(lastDayProblems({ ...empty, day: '2026-10-01', kind: 'DISMISSED' }, firstDay)).toEqual({ day: 'Choose Sun 1 Nov 2026 or later.', reason: 'Write what happened.' });
    expect(lastDayProblems({ ...empty, day: today, kind: 'RESIGNED' }, firstDay)).toEqual({});
    expect(lastDayProblems({ ...empty, day: '2026-10-20', kind: 'RESIGNED' }, '2026-10-01')).toEqual({});
  });

  it('that is there already may be confirmed, and every change of it needs a reason', () => {
    const old = lastDayFormOf(jobOf({ lastDay: leftOn('2026-06-30') }));
    expect(old).toMatchObject({ day: '2026-06-30', kind: 'RESIGNED', reason: '' });
    expect(lastDayNeedsReason(old)).toBe(true);
    expect(lastDayProblems(old, firstDay)).toEqual({ reason: 'Write why it changes.' });
    expect(lastDayProblems({ ...old, reason: 'A typing mistake' }, firstDay)).toEqual({});
  });
});

it('a joining day is another one than before, with a reason', () => {
  const problems = (day: string, reason = 'Typed wrong') => joiningDayProblems({ job, day, reason });
  expect([problems(''), problems('2025-09-01'), problems('2025-09-02', ''), problems('2025-09-02')]).toEqual([{ day: 'Choose the joining day.' }, { day: 'This is the joining day already.' }, { reason: 'Write why it changes.' }, {}]);
});
