import { parseDay } from '../payroll/pay-lines';
import { begun, settled, withLastDay, type JobState, type Person } from './job-state';
import { newIn, withChange, type JobChange } from './job-lines';
import { byDay, stepsIn, tableOf, type JoinerLeaverLine } from './joiners-leavers';

const day = parseDay;
const TODAY = day('2026-12-24');
const HR = { id: 'meena', now: new Date('2026-12-24T09:30:00Z') };
const ASHA: Person = {
  id: 'asha', companyId: 'c1', name: 'Asha', userId: null, shopId: 'main', departmentId: null, designation: 'Cashier', reportsToId: null, employmentType: 'FULL_TIME',
  joiningDate: day('2026-12-02'), exitDate: null, status: 'ACTIVE', isActive: true, dateOfBirth: null, jobVersion: 1,
};
const changed = (state: JobState, from: string, what: JobChange) =>
  settled({ ...state, lines: withChange(state.lines, day(from), newIn(state.lines, day(from), what), { reason: 'Because', enteredById: HR.id, enteredAt: HR.now }) }, TODAY);
const left = (state: JobState, on: string) => withLastDay(state, { day: day(on), kind: 'RESIGNED', reason: null, enteredById: HR.id, enteredAt: HR.now }, TODAY);
const steps = (state: JobState, from = '2026-12-01', to = '2026-12-24') =>
  stepsIn(state, day(from), day(to)).map(({ step, day: on, job, leaving }) => [step, on.toISOString().slice(0, 10), job.shopId, job.designation, leaving]);

describe('who joined and left in a period', () => {
  it('each step has the job of its own day', () => {
    const state = left(changed(begun(ASHA, HR), '2026-12-10', { shopId: 'second', designation: 'Lead' }), '2026-12-20');
    expect(steps(state)).toEqual([['JOINED', '2026-12-02', 'main', 'Cashier', null], ['LEFT', '2026-12-20', 'second', 'Lead', 'RESIGNED']]);
  });

  it('the first and the last day of the period belong to it, and the days around it do not', () => {
    const state = left(begun(ASHA, HR), '2026-12-20');
    expect(steps(state, '2026-12-02', '2026-12-20')).toHaveLength(2);
    expect(steps(state, '2026-12-03', '2026-12-19')).toEqual([]);
  });

  it('somebody without a joining day and without a last day is in no period', () => {
    expect(steps(begun({ ...ASHA, joiningDate: null }, HR), '2000-01-01')).toEqual([]);
  });
});

const line = (more: Partial<JoinerLeaverLine> = {}): JoinerLeaverLine => ({
  employeeId: 'e1', name: 'Asha', employeeCode: 'EMP-1', step: 'JOINED', day: '2026-12-02', shop: { id: 's1', name: 'Main shop' }, department: { id: 'd1', name: 'Sales' }, designation: 'Cashier',
  employmentType: 'FULL_TIME', leaving: null, ...more,
});

it('the table has the words of the page, and nothing about pay', () => {
  const { columns, rows } = tableOf([line(), line({ step: 'LEFT', day: '2026-12-20', shop: null, department: null, designation: null, employmentType: 'PART_TIME', leaving: 'CONTRACT_ENDED' })]);
  expect(columns).toEqual(['Employee number', 'Name', 'Joined or left', 'Day', 'Shop', 'Department', 'Designation', 'Employment type', 'How the job ended']);
  expect(rows).toEqual([
    ['EMP-1', 'Asha', 'Joined', '2026-12-02', 'Main shop', 'Sales', 'Cashier', 'Full time', ''],
    ['EMP-1', 'Asha', 'Left', '2026-12-20', '', '', '', 'Part time', 'Contract ended'],
  ]);
});

it('the oldest day comes first, then the name; who joins and leaves on one day has joined first', () => {
  const lines = [line({ name: 'Bala', employeeId: 'e2' }), line(), line({ step: 'LEFT' }), line({ name: 'Zoya', employeeId: 'e3', day: '2026-12-01' })];
  expect(lines.sort(byDay).map(({ name, step }) => `${name} ${step}`)).toEqual(['Zoya JOINED', 'Asha JOINED', 'Asha LEFT', 'Bala JOINED']);
});
