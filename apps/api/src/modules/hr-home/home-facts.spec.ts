import { Prisma } from '@prisma/client';
import { lastApproval, lateRun, leftBy, listOf, newestRun, peopleCounts, runsIn, sameNumbers, worksOn } from './home-facts';

const day = (text: string) => new Date(text);
const TODAY = day('2026-12-24');
const person = (name: string, more = {}) => ({ id: name.toLowerCase(), name, status: 'ACTIVE' as const, isActive: true, joiningDate: day('2024-03-04') as Date | null, exitDate: null as Date | null, phone: null as string | null, ...more });

describe('the people of Home', () => {
  const people = [
    person('Asha'),
    person('Bala', { joiningDate: day('2026-11-25') }),
    person('Chitra', { joiningDate: day('2026-11-24') }),
    person('Deepa', { status: 'ON_NOTICE', exitDate: day('2027-01-23') }),
    person('Esha', { status: 'ON_NOTICE', exitDate: day('2027-01-24') }),
    person('Farid', { exitDate: TODAY }),
    person('Gita', { joiningDate: null }),
    // None of these works here today.
    person('Hari', { joiningDate: day('2026-12-25') }),
    person('Indu', { status: 'EXITED', isActive: false, exitDate: day('2026-12-23') }),
    person('John', { exitDate: day('2026-12-01') }),
    person('Kavi', { status: 'EXITED' }),
  ];

  it('are those who work here today', () => {
    expect(worksOn(people, TODAY).map(({ name }) => name)).toEqual(['Asha', 'Bala', 'Chitra', 'Deepa', 'Esha', 'Farid', 'Gita']);
  });
  it('joined in the last 30 days and leave within the next 30, both with today', () => {
    expect(peopleCounts(worksOn(people, TODAY), TODAY)).toEqual({ working: 7, onNotice: 2, joined: 1, leaving: 2 });
    expect(peopleCounts([], TODAY)).toEqual({ working: 0, onNotice: 0, joined: 0, leaving: 0 });
  });
  it('names 20 and says how many there are, without anything else about them', () => {
    const many = Array.from({ length: 25 }, (_, at) => person(`Person ${at}`, { phone: '9876500001' }));
    expect(listOf(many)).toEqual({ count: 25, people: many.slice(0, 20).map(({ id, name }) => ({ id, name })) });
  });
});

describe('the payroll runs', () => {
  type Run = Parameters<typeof runsIn>[0][number];
  const run = (month: number, status: Run['status'], employeeCount: number, net: string, more: Partial<Run> = {}): Run => ({ id: `run ${month}`, periodYear: 2026, periodMonth: month, status, employeeCount, netTotal: new Prisma.Decimal(net), reviewedAt: null, approvedAt: null, ...more });
  const [sent, approved] = [day('2026-12-23T10:00:00Z'), day('2026-12-01T10:00:00Z')];
  const november = run(11, 'PAID', 23, '398000', { approvedAt: approved });
  const december = run(12, 'REVIEW', 24, '410000', { reviewedAt: sent });

  it('says how the newest one differs from the one before', () => {
    expect(newestRun([december, november])).toEqual({ month: '2026-12', status: 'REVIEW', people: 24, net: '410000.00', before: { month: '2026-11', people: 1, net: '12000.00' } });
    expect(newestRun([november, december])).toMatchObject({ before: { month: '2026-12', people: -1, net: '-12000.00' } });
    expect(newestRun([november])).toMatchObject({ before: null });
    expect(newestRun([])).toBeNull();
  });
  it('knows no number while the payslips are not made, of this run or an older one', () => {
    const empty = run(12, 'DRAFT', 0, '0');
    expect(newestRun([empty, november])).toEqual({ month: '2026-12', status: 'DRAFT', people: null, net: null, before: null });
    expect(newestRun([december, run(11, 'DRAFT', 0, '0'), run(10, 'PAID', 21, '397999.5')])).toMatchObject({ before: { month: '2026-10', people: 3, net: '12000.50' } });
  });
  it('that wait for the Owner, and that are not paid', () => {
    const late = run(9, 'APPROVED', 49, '1', { reviewedAt: sent, approvedAt: approved });
    expect(runsIn([december, november, late], 'REVIEW')).toEqual([{ id: 'run 12', ownerOnly: false, month: '2026-12', since: sent.toISOString() }]);
    expect(runsIn([december, november, late], 'APPROVED')).toEqual([{ id: 'run 9', ownerOnly: false, month: '2026-09', since: approved.toISOString() }]);
    expect(runsIn([{ ...december, id: 'own', ownerOnly: true }, december], 'REVIEW').map(({ id, ownerOnly }) => [id, ownerOnly])).toEqual([['own', true], ['run 12', false]]);
  });
  it('one of the new payroll is late from the day after its pay was due, and on every day while a salary is held', () => {
    const january = { ...run(1, 'APPROVED', 3, '41880', { approvedAt: day('2027-02-02T06:30:00Z') }), periodYear: 2027, type: 'MONTHLY' as const };
    const [due, approvedOn] = [day('2027-02-05'), day('2027-02-02')];
    const open = [{ state: 'OPEN' as const, count: 2 }, { state: 'PAID' as const, count: 1 }];
    expect(lateRun(january, { states: open, due, approvedOn }, day('2027-02-05'))).toBeNull();
    const row = { id: 'run 1', ownerOnly: false, month: '2027-01', since: '2027-02-02T06:30:00.000Z', due: '2027-02-05' };
    expect(lateRun(january, { states: open, due, approvedOn }, day('2027-02-06'))).toEqual({ ...row, open: 2, held: 0 });
    expect(lateRun(january, { states: [...open, { state: 'HELD', count: 1 }], due, approvedOn }, day('2027-02-03'))).toEqual({ ...row, open: 2, held: 1 });
    expect(lateRun(january, { states: [{ state: 'PAID', count: 3 }], due, approvedOn }, day('2027-03-06'))).toBeNull();
    // Without a day of its own the approval counts.
    expect(lateRun(january, { states: open, due: null, approvedOn }, day('2027-02-02'))).toBeNull();
    expect(lateRun(january, { states: open, due: null, approvedOn }, day('2027-02-03'))).toMatchObject({ due: null, open: 2 });
    // Approved before there were payments: nobody can be paid by it.
    expect(lateRun(january, { states: [], due, approvedOn }, day('2027-02-05'))).toBeNull();
    expect(lateRun(january, { states: [], due, approvedOn }, day('2027-02-06'))).toEqual({ ...row, open: 0, held: 0 });
    // Nobody gets anything from it.
    expect(lateRun({ ...january, netTotal: new Prisma.Decimal(0) }, { states: [], due, approvedOn }, day('2027-03-06'))).toBeNull();
  });
  it('the last approval is that of the newest run that has one, or 30 days ago', () => {
    expect(lastApproval([december, november, run(10, 'PAID', 1, '1', { approvedAt: sent })], TODAY)).toEqual({ at: approved, month: '2026-11' });
    expect(lastApproval([december], TODAY)).toEqual({ at: day('2026-11-24'), month: null });
  });
});

describe('who left', () => {
  const line = (employeeId: string | null, ...changes: { field: string; from?: string; to: string }[]) => ({ employeeId, changes });
  const EXIT = { field: 'status', from: 'ON_NOTICE', to: 'EXITED' };
  const ARCHIVED = { field: 'isActive', from: 'true', to: 'false' };
  const leavers = [person('Asha', { status: 'EXITED' }), person('Bala', { isActive: false }), person('Chitra'), person('Deepa', { status: 'EXITED', isActive: false })];
  const left = (...lines: ReturnType<typeof line>[]) => leftBy(lines, new Map(leavers.map((one) => [one.id, one]))).map(({ name }) => name);

  it('is each person once, the newest first', () => {
    expect(left(line('bala', ARCHIVED), line('asha', { field: 'exitDate', to: '2026-12-20' }, EXIT), line('bala', ARCHIVED))).toEqual(['Bala', 'Asha']);
  });
  it('is nobody who was archived before, whose last day was only set right since', () => {
    expect(left(line('deepa', EXIT))).toEqual([]);
    expect(left(line('deepa', EXIT), line('deepa', { field: 'exitDate', to: '2026-12-20' }, ARCHIVED))).toEqual(['Deepa']);
  });
  it('is nobody who came back, whose record was only archived later, or who is not known', () => {
    expect(left(line('chitra', EXIT), line('deepa', ARCHIVED), line('nobody', EXIT), line(null, EXIT))).toEqual([]);
    expect(left(line('deepa', ARCHIVED), line('deepa', EXIT))).toEqual(['Deepa']);
  });
});

describe('one mobile number for two people', () => {
  it('finds it however it was typed, and never says it', () => {
    const people = [person('Vani', { phone: '+91 98765 00001' }), person('Asha', { phone: '9876500001' }), person('Bala', { phone: '9876500002' }), person('Chitra', { phone: '09876500002' }), person('Deepa', { phone: '9876500003' }), person('Esha', { phone: '12' }), person('Farid', { phone: '12' })];
    const same = sameNumbers(people);
    expect(same.map((group) => group.map(({ name }) => name))).toEqual([['Asha', 'Vani'], ['Bala', 'Chitra']]);
    expect(JSON.stringify(same)).not.toMatch(/\d{5}/);
  });
  it('not with somebody who has left', () => {
    expect(sameNumbers([person('Asha', { phone: '9876500001' }), person('Bala', { phone: '9876500001', status: 'EXITED' })])).toEqual([]);
  });
});
