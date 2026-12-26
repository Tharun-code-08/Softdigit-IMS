import { type HrPaymentState, Prisma } from '@prisma/client';
import { parseDay } from '../pay-lines';
import { monthStart } from '../pay-months';
import { areNamed, fileNameOf, filesOf, type Hold, holdFor, holdOf, isLate, isMade, lastPayment, newLines, type PaidSlip, paidState, referenceOf, type RunOfPayments } from './payment-lines';

const D = (amount: string) => new Prisma.Decimal(amount);
const of = (...states: HrPaymentState[]) => states.map((state) => ({ state }));
const [december, january] = ['2026-12', '2027-01'].map(monthStart);
const MONTHLY: RunOfPayments = { id: '7d1c0000-0000-4000-8000-000000000001', type: 'MONTHLY', month: january };

describe('whether a run is paid', () => {
  const APPROVED = { status: 'APPROVED', netTotal: D('39661.00') } as const;

  it.each([
    ['a draft', { ...APPROVED, status: 'DRAFT' }, [], 'NONE'],
    ['in review, with an older mistake', { ...APPROVED, status: 'REVIEW' }, ['MISTAKE'], 'NONE'],
    ['approved before there were payments', APPROVED, [], 'NONE'],
    ['nobody gets money', { ...APPROVED, netTotal: D('0.00') }, [], 'ALL'],
    ['nobody is paid', APPROVED, ['OPEN'], 'NONE'],
    ['one is held', APPROVED, ['PAID', 'HELD'], 'PART'],
    ['one is open', APPROVED, ['PAID', 'OPEN'], 'PART'],
    ['one came back and was paid again', APPROVED, ['PAID', 'CAME_BACK'], 'ALL'],
    ['one came back', APPROVED, ['CAME_BACK', 'OPEN'], 'NONE'],
    ['one was a mistake', APPROVED, ['MISTAKE', 'OPEN'], 'NONE'],
    ['all are paid', { ...APPROVED, status: 'PAID' }, ['PAID', 'PAID'], 'ALL'],
  ] as [string, Parameters<typeof paidState>[0], HrPaymentState[], string][])('is paid only when nobody is open or held: %s', (_, run, states, paid) => {
    expect(paidState(run, of(...states), of(...states))).toBe(paid);
  });

  it('is told by the lines that the reader sees, and whether there are payments by all of them', () => {
    expect(paidState(APPROVED, of('PAID', 'OPEN'), of('PAID'))).toBe('ALL');
    expect(paidState(APPROVED, of('PAID', 'OPEN'), of('OPEN'))).toBe('NONE');
    expect(isMade(APPROVED, [])).toBe(false);
    expect(isMade(APPROVED, of('MISTAKE'))).toBe(false);
    expect([isMade(APPROVED, of('HELD')), isMade({ ...APPROVED, status: 'REVIEW' }, []), isMade({ ...APPROVED, netTotal: D('0') }, [])]).toEqual([true, true, true]);
  });

  it('is late from the day after its pay was due, and on every day while a salary is held', () => {
    const [due, next, approved] = ['2027-02-05', '2027-02-06', '2027-02-02'].map(parseDay);
    expect([isLate(of('OPEN'), due, approved, due), isLate(of('OPEN'), due, approved, next), isLate(of('PAID'), due, approved, next)]).toEqual([false, true, false]);
    expect(isLate(of('PAID', 'HELD'), due, approved, approved)).toBe(true);
    // Without a day of its own it is the approval that counts.
    expect([isLate(of('OPEN'), null, approved, approved), isLate(of('OPEN'), null, approved, parseDay('2027-02-03'))]).toEqual([false, true]);
  });
});

it('gives each payment a reference of its own, which every bank can take', () => {
  const reference = referenceOf('3f9a0c1b-2d4e-4c00-8000-000000000001', january);
  expect(reference).toBe('SAL27013F9A0C1B2D');
  expect(reference).toMatch(/^[A-Z0-9]{17}$/);
  expect(referenceOf('4f9a0c1b-2d4e-4c00-8000-000000000001', january)).not.toBe(reference);
  expect(referenceOf('3f9a0c1b-2d4e-4c00-8000-000000000001', december)).toBe('SAL26123F9A0C1B2D');
});

it('a line leaves its file only when somebody says so of exactly the files that the lines stand in', () => {
  const lines = [{ fileId: 'b' }, { fileId: 'a' }, { fileId: 'b' }, { fileId: null }];
  expect(filesOf(lines, null)).toEqual(['a', 'b']);
  expect(filesOf(lines, 'b')).toEqual(['a']);
  expect(areNamed(['a', 'b'], ['b', 'a'])).toBe(true);
  for (const said of [[], ['a'], ['a', 'c'], ['a', 'b', 'c'], ['a', 'a'], ['a', 'b', 'b']]) expect([said, areNamed(['a', 'b'], said)]).toEqual([said, false]);
  // Nobody asked about a file, so naming one means that the page was another one.
  expect([areNamed([], []), areNamed([], ['a'])]).toEqual([true, false]);
});

it('names on the run the newest day, and one reference only when all are the same', () => {
  const [fourth, fifth] = ['2027-02-04', '2027-02-05'].map(parseDay);
  expect(lastPayment([{ paidOn: fifth, reference: 'N1' }, { paidOn: fourth, reference: 'N1' }])).toEqual({ paymentDate: fifth, paymentReference: 'N1' });
  expect(lastPayment([{ paidOn: fourth, reference: 'N1' }, { paidOn: fifth, reference: null }])).toEqual({ paymentDate: fifth, paymentReference: null });
});

describe('what holds a salary', () => {
  const hold = (id: string, month: Date, runId: string | null = null): Hold => ({ id, month, runId, reason: 'Keys not returned' });
  const extra: RunOfPayments = { id: 'extra', type: 'EXTRA', month: january };
  const leaver: RunOfPayments = { id: 'leaver', type: 'LEAVER', month: january };

  it('is a hold of the month whose normal pay is in the run, in a monthly run also of its own month, or one of the very run', () => {
    expect(holdOf([hold('h', january)], MONTHLY, [january])?.id).toBe('h');
    expect(holdOf([hold('h', january)], MONTHLY, [])?.id).toBe('h');
    expect(holdOf([hold('h', december)], MONTHLY, [december, january])?.id).toBe('h');
    expect(holdOf([hold('h', december)], MONTHLY, [january])).toBeNull();
    // A bonus paid by itself is no salary of January.
    expect(holdOf([hold('h', january)], extra, [])).toBeNull();
    // December was held in the monthly draft, and the last pay has it.
    expect(holdOf([hold('h', december)], leaver, [december])?.id).toBe('h');
    expect(holdOf([hold('h', january, 'extra')], extra, [])?.id).toBe('h');
    expect(holdOf([hold('h', january, 'extra')], MONTHLY, [january])).toBeNull();
    expect(holdOf([hold('month', january), hold('run', january, 'leaver')], leaver, [january])?.id).toBe('run');
  });

  it('belongs to the newest month that the run holds, and without one, or beside the monthly runs, to the run alone', () => {
    expect(holdFor(MONTHLY, [december, january])).toEqual({ month: january, runId: null });
    expect(holdFor(MONTHLY, [december])).toEqual({ month: december, runId: null });
    // Nothing but arrears: another run can have the month itself.
    expect(holdFor(MONTHLY, [])).toEqual({ month: january, runId: MONTHLY.id });
    expect(holdFor(leaver, [december, january])).toEqual({ month: january, runId: 'leaver' });
    expect(holdFor(extra, [])).toEqual({ month: january, runId: 'extra' });
    for (const [run, months] of [[MONTHLY, []], [leaver, [january]], [extra, []]] as const) expect(holdOf([hold('h', holdFor(run, months).month, holdFor(run, months).runId)], run, months)?.id).toBe('h');
  });
});

describe('the payments that an approval makes', () => {
  const slip = (employeeId: string, net: string, holdsMonth: Date | null = january): PaidSlip => ({ employeeId, net: D(net), holdsMonth });
  const made = (slips: PaidSlip[], total: string, holds: Record<string, Hold[]> = {}) =>
    newLines(slips, D(total), MONTHLY, new Map(Object.entries(holds)))?.map(({ employeeId, amount, hold }) => [employeeId, amount.toFixed(2), hold?.id ?? null]) ?? null;

  it('are one for each person who gets something', () => {
    const slips = [slip('asha', '9000.00'), slip('bala', '7598.00'), slip('chitra', '7358.00'), slip('devi', '15705.00'), slip('esha', '0.00')];
    expect(made(slips, '39661.00')).toEqual([['asha', '9000.00', null], ['bala', '7598.00', null], ['chitra', '7358.00', null], ['devi', '15705.00', null]]);
  });

  it('are one over all payslips of a person', () => {
    expect(made([slip('asha', '10455.00', december), slip('bala', '1.00'), slip('asha', '9079.59')], '19535.59')).toEqual([['asha', '19534.59', null], ['bala', '1.00', null]]);
  });

  it('start as held when somebody has held the salary', () => {
    const holds = { bala: [{ id: 'h', month: january, runId: null, reason: 'x' }] };
    expect(made([slip('asha', '1.00'), slip('bala', '2.00')], '3.00', holds)).toEqual([['asha', '1.00', null], ['bala', '2.00', 'h']]);
  });

  it('start as held also by the month that is paid late, and not by one that another run has', () => {
    const holds = { asha: [{ id: 'h', month: december, runId: null, reason: 'x' }] };
    expect(made([slip('asha', '1570.00', december), slip('asha', '15705.00')], '17275.00', holds)).toEqual([['asha', '17275.00', 'h']]);
    expect(made([slip('asha', '15705.00')], '15705.00', holds)).toEqual([['asha', '15705.00', null]]);
    // Nothing but arrears: the payslip holds no month, but the run is that of January.
    expect(made([slip('asha', '2000.00', null)], '2000.00', holds)).toEqual([['asha', '2000.00', null]]);
    expect(made([slip('asha', '2000.00', null)], '2000.00', { asha: [{ ...holds.asha[0], month: january }] })).toEqual([['asha', '2000.00', 'h']]);
  });

  it('are none when the payslips are not the approved total, and nobody is paid 0 or less', () => {
    expect(made([slip('asha', '9000.00')], '9000.01')).toBeNull();
    expect(made([slip('esha', '0.00')], '0.00')).toEqual([]);
    expect(made([slip('asha', '9000.00'), slip('bala', '-1.00')], '8999.00')).toEqual([['asha', '9000.00', null]]);
    // Both payslips of a person count, also one below 0.
    expect(made([slip('asha', '-500.00', december), slip('asha', '9000.00')], '8500.00')).toEqual([['asha', '8500.00', null]]);
  });
});

it('each run and each file has a name of its own', () => {
  const name = (run: Partial<RunOfPayments>, file: { no?: number; own?: boolean; format?: string } = {}, code: string | null = null) => fileNameOf({ ...MONTHLY, ...run }, { no: 1, own: false, format: 'xlsx', ...file }, code);
  expect(name({})).toBe('salaries-2027-01-file-1.xlsx');
  expect(name({}, { no: 2, own: true, format: 'csv' })).toBe('salaries-2027-01-own-file-2.csv');
  expect(name({ type: 'LEAVER' }, {}, 'E/0 7')).toBe('salaries-2027-01-leaver-E-0-7-7d1c-file-1.xlsx');
  expect(name({ type: 'LEAVER', id: '9a00' }, {}, 'E-0-7')).toBe('salaries-2027-01-leaver-E-0-7-9a00-file-1.xlsx');
  expect(name({ type: 'EXTRA' })).toBe('salaries-2027-01-extra-7d1c-file-1.xlsx');
});
