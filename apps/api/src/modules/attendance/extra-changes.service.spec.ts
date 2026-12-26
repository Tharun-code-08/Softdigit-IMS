import { RoleName } from '@prisma/client';
import { HrOffice } from '../../common/auth/hr-office.service';
import type { RequestUser } from '../../common/types/request-user';
import { parseDay } from '../payroll/pay-lines';
import { NO_PERSON } from './attendance-changes.service';
import { ExtraChangesService } from './extra-changes.service';
import { loadExtra } from './extra.loader';
import { choice, confirmation, full, holiday, on, view, worked, type Given } from './extra.testing';

jest.mock('./extra.loader', () => ({ loadExtra: jest.fn() }));

const [ASHA, BALA] = ['a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002'];
const NOW = on('25 12:00');
const HR = { id: 'hr', companyId: 'c1', role: RoleName.ADMIN, permissions: ['employee:write'] } as unknown as RequestUser;
const LONG: Given = { punches: worked('11', 10) };
const FEAST: Given = { days: { 14: holiday('14') }, punches: worked('14', 5) };
const FREE = { employeeId: ASHA, date: parseDay(full('13')), companyId: 'c1', shiftId: null };

/** `given`: the days of each person. `userOf`: whose login a person has. `rosterShift`: undefined when the roster has nothing of its own for a day. */
function setup(given: Record<string, Given>, { userOf = {}, rosterShift, line, archived = false, plannedSince = [] }: { userOf?: Record<string, string>; rosterShift?: string | null; line?: object; archived?: boolean; plannedSince?: string[] } = {}) {
  const steps: string[] = [];
  const write = (name: string) => jest.fn(async (_: unknown) => { steps.push(name); return {}; });
  const tx = {
    // The lock of the months comes first each time, and is not told here.
    $executeRaw: jest.fn(async (_: unknown, key: string) => { const what = key.split(':')[1]; if (what !== 'months') steps.push(`lock ${what}`); }),
    $queryRaw: jest.fn(async (sql: TemplateStringsArray, id: string) => {
      // No month is closed.
      if (/hr_month_locks/.test(sql.join(''))) return [];
      steps.push(`lock ${id === ASHA ? 'Asha' : 'Bala'}`);
      return id in given ? [{ id, name: id === ASHA ? 'Asha' : 'Bala', userId: userOf[id] ?? null }] : [];
    }),
    hrExtraTime: { createMany: write('confirmed') },
    hrHolidayWork: { create: write('chosen'), update: write('taken back'), findFirst: jest.fn(async () => line ?? null) },
    hrRosterDay: { findUnique: jest.fn(async () => (rosterShift === undefined ? null : { shiftId: rosterShift })), upsert: write('free day'), updateMany: write('shift again'), deleteMany: write('usual shift') },
    hrLeaveRequest: { findMany: jest.fn(async () => []) },
    shift: { findFirst: jest.fn(async () => (archived ? null : { id: 's1' })) },
    hrHistory: { create: write('history'), findMany: jest.fn(async (_: unknown) => plannedSince.map((days) => ({ changes: [{ field: 'days', from: null, to: days }, { field: 'to', from: null, to: 'Day off' }] }))) },
    tenantRegionalSettings: { findUnique: jest.fn(async () => ({ timeZone: 'Asia/Kolkata' })) },
  };
  const prisma = {
    ...tx,
    employee: { findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.filter((id) => id in given).map((id) => ({ id, name: id === ASHA ? 'Asha' : 'Bala' }))) },
    $transaction: jest.fn((work: (tx: unknown) => Promise<unknown>) => work(tx)),
  };
  jest.mocked(loadExtra).mockImplementation(async (_, { employeeIds: [id], clock }) => new Map([[id, { theirs: {} as never, view: view({ ...given[id], clock }) }]]));
  const audit = { logTenant: jest.fn() };
  const service = new ExtraChangesService(prisma as never, audit as never, new HrOffice({ isEnabled: async () => false } as never));
  const changesOf = () => tx.hrHistory.create.mock.calls.map(([{ data }]: any[]) => ({ action: data.action, employeeId: data.employeeId, reason: data.reason, changes: data.changes.map((one: { field: string; from: string | null; to: string | null }) => [one.field, one.from, one.to]) }));
  return { tx, prisma, audit, service, steps, changesOf };
}

const confirm = (employeeId = ASHA, more: object = {}) => ({ employeeId, date: full('11'), part: 'DAY' as const, found: 120, minutes: 120, ...more });
const otherDay = { employeeId: ASHA, date: full('14'), choice: 'OTHER_DAY' as const, otherDay: full('13'), madeBy: 'PERSON' as const };
const problems = ({ results }: { results: { problem: string | null }[] }) => results.map(({ problem }) => problem);

describe('what HR confirms and enters', () => {
  beforeEach(() => { jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] }); });
  afterEach(() => { jest.useRealTimers(); });

  it('answers in the order sent, and saves one person after the other in the order of their ids', async () => {
    const { service, steps, audit, tx } = setup({ [ASHA]: LONG, [BALA]: LONG });
    const answer = await service.confirm(HR, { items: [confirm(BALA), confirm('c0000000-0000-4000-8000-000000000003'), confirm()] });
    expect(answer).toEqual({
      done: 2, results: [
        { employeeId: BALA, name: 'Bala', date: full('11'), part: 'DAY', ok: true, problem: null, before: null, after: null },
        expect.objectContaining({ name: '', ok: false, problem: NO_PERSON }), expect.objectContaining({ employeeId: ASHA, ok: true }),
      ],
    });
    expect(steps).toEqual(['lock Asha', 'confirmed', 'history', 'lock Bala', 'confirmed', 'history']);
    expect(tx.hrExtraTime.createMany).toHaveBeenCalledWith({ data: [{ companyId: 'c1', employeeId: ASHA, date: parseDay(full('11')), part: 'DAY', found: 120, confirmed: 120, reason: null, confirmedAt: NOW, confirmedById: 'hr' }] });
    expect(audit.logTenant).toHaveBeenCalledWith(HR, expect.objectContaining({ entityType: 'ATTENDANCE', newValues: { event: 'EXTRA_TIME_CONFIRMED', employeeIds: [ASHA, BALA], days: [full('11')] } }));
  });

  it('one who fails does not stop the others', async () => {
    const { service, tx } = setup({ [ASHA]: LONG, [BALA]: LONG });
    tx.hrExtraTime.createMany.mockRejectedValueOnce(new Error('gone'));
    (service as unknown as { logger: { error: jest.Mock } }).logger.error = jest.fn();
    expect((await service.confirm(HR, { items: [confirm(), confirm(BALA)] })).results.map(({ ok }) => ok)).toEqual([false, true]);
  });

  it('nobody confirms their own, also without an HR role in the company; the Owner does', async () => {
    const { service, steps } = setup({ [ASHA]: LONG }, { userOf: { [ASHA]: 'hr' } });
    expect(problems(await service.confirm(HR, { items: [confirm()] }))).toEqual(['This is your own record. Only the Owner can change it.']);
    expect(steps).toEqual(['lock Asha']);
    expect(problems(await service.confirm({ ...HR, role: RoleName.OWNER }, { items: [confirm()] }))).toEqual([null]);
  });

  it('the same again is no second line, another number is one after the first', async () => {
    const ahead = '26 09:00';
    const { service, tx, changesOf } = setup({ [ASHA]: { ...LONG, facts: { confirmations: [confirmation('11', 'DAY', 120, 120, ahead)] } } });
    expect(problems(await service.confirm(HR, { items: [confirm()] }))).toEqual([null]);
    expect(changesOf()).toEqual([]);
    expect(problems(await service.confirm(HR, { items: [confirm()], undecided: true }))).toEqual(['Somebody has confirmed this already.']);
    await service.confirm(HR, { items: [confirm(ASHA, { minutes: 60, reason: 'Only this' })] });
    const { data } = tx.hrExtraTime.createMany.mock.calls.at(-1)![0] as { data: { confirmedAt: Date }[] };
    expect(data[0].confirmedAt).toEqual(new Date(on(ahead).getTime() + 1));
    expect(changesOf()).toEqual([{ action: 'EXTRA_TIME_CONFIRMED', employeeId: ASHA, reason: 'Only this', changes: [['date', null, full('11')], ['part', null, 'DAY'], ['found', null, '120'], ['minutes', '120', '60']] }]);
  });

  it.each([[undefined, null], [null, null], ['s1', 's1']])('another day off is free in the roster, which had %s for it', async (rosterShift, shiftBeforeId) => {
    const { service, steps, tx, changesOf } = setup({ [ASHA]: FEAST }, { rosterShift });
    expect(await service.choose(HR, { items: [otherDay] })).toMatchObject({ done: 1, results: [{ part: null, ok: true }] });
    expect(steps).toEqual(['lock shifts', 'lock holidays', 'lock Asha', 'chosen', 'free day', 'history']);
    expect(tx.hrHolidayWork.create).toHaveBeenCalledWith({ data: { companyId: 'c1', employeeId: ASHA, date: parseDay(full('14')), choice: 'OTHER_DAY', madeBy: 'PERSON', otherDay: FREE.date, shiftBeforeId, enteredAt: NOW, enteredById: 'hr' } });
    expect(tx.hrRosterDay.upsert).toHaveBeenCalledWith({ where: { employeeId_date: { employeeId: ASHA, date: FREE.date } }, create: FREE, update: { shiftId: null } });
    expect(changesOf()).toEqual([{ action: 'HOLIDAY_WORK_SET', employeeId: ASHA, reason: undefined, changes: [['date', null, full('14')], ['choice', null, 'OTHER_DAY'], ['madeBy', null, 'PERSON'], ['otherDay', null, full('13')]] }]);
  });

  it('double pay leaves the roster alone, and a second choice is refused', async () => {
    const { service, steps } = setup({ [ASHA]: FEAST });
    const double = { employeeId: ASHA, date: full('14'), choice: 'DOUBLE_PAY' as const, madeBy: 'NONE_MADE' as const };
    await service.choose(HR, { items: [double] });
    expect(steps).toEqual(['lock Asha', 'chosen', 'history']);
    const standing = setup({ [ASHA]: { ...FEAST, facts: { choices: [choice('14')] } } });
    expect(problems(await standing.service.choose(HR, { items: [double] }))).toEqual(['A choice is entered already. Take it back first.']);
    expect(standing.steps).toEqual(['lock Asha']);
  });

  describe('taken back', () => {
    const LINE = { employeeId: ASHA, date: parseDay(full('14')), choice: 'OTHER_DAY', otherDay: FREE.date, shiftBeforeId: 's1', enteredAt: on('20 10:00') };
    const status = (work: Promise<unknown>) => work.then(() => 'done', (error: { getStatus: () => number }) => error.getStatus());

    it('the other day gets the shift it had, while it is still free', async () => {
      const { service, steps, tx, changesOf } = setup({ [ASHA]: FEAST }, { line: LINE });
      expect(await service.takeBack(HR, 'h1', false)).toEqual({ ok: true });
      expect(steps).toEqual(['lock shifts', 'lock holidays', 'lock Asha', 'taken back', 'shift again', 'history']);
      expect(tx.hrHolidayWork.update).toHaveBeenCalledWith({ where: { id: 'h1' }, data: { takenBackAt: NOW, takenBackById: 'hr', dayOffKept: false } });
      expect(tx.hrRosterDay.updateMany).toHaveBeenCalledWith({ where: FREE, data: { shiftId: 's1' } });
      expect(changesOf()).toEqual([{ action: 'HOLIDAY_WORK_TAKEN_BACK', employeeId: ASHA, reason: undefined, changes: [['date', null, full('14')], ['choice', 'OTHER_DAY', null], ['otherDay', full('13'), null]] }]);
    });

    it('the usual shift counts again when there was none of its own, or it is in the archive', async () => {
      for (const more of [{ line: { ...LINE, shiftBeforeId: null } }, { line: LINE, archived: true }]) {
        const { service, tx, steps } = setup({ [ASHA]: FEAST }, more);
        await service.takeBack(HR, 'h1', false);
        expect(steps).toContain('usual shift');
        expect(tx.hrRosterDay.deleteMany).toHaveBeenCalledWith({ where: FREE });
      }
    });

    it.each([[full('13')], [`${full('12')} to ${full('15')}`]])('what somebody planned for the other day since stays, also a day off: %s', async (days) => {
      const { service, steps, tx } = setup({ [ASHA]: FEAST }, { line: LINE, plannedSince: [days] });
      expect(await service.takeBack(HR, 'h1', false)).toEqual({ ok: true });
      expect(steps).toEqual(['lock shifts', 'lock holidays', 'lock Asha', 'taken back', 'history']);
      expect(tx.hrHistory.findMany).toHaveBeenCalledWith({ where: { companyId: 'c1', employeeId: ASHA, action: 'ROSTER_DAYS_CHANGED', createdAt: { gt: LINE.enteredAt } }, select: { changes: true } });
    });

    it('a change of other days in the roster says nothing about it', async () => {
      const { service, steps } = setup({ [ASHA]: FEAST }, { line: LINE, plannedSince: [full('12'), `${full('14')} to ${full('20')}`] });
      await service.takeBack(HR, 'h1', false);
      expect(steps).toContain('shift again');
    });

    it('the free day can stay, which double pay has none of', async () => {
      const kept = setup({ [ASHA]: FEAST }, { line: LINE });
      await kept.service.takeBack(HR, 'h1', true);
      expect(kept.steps).toEqual(['lock shifts', 'lock holidays', 'lock Asha', 'taken back', 'history']);
      expect(kept.changesOf()[0].changes.at(-1)).toEqual(['dayOff', null, 'KEPT']);
      const double = setup({ [ASHA]: FEAST }, { line: { ...LINE, choice: 'DOUBLE_PAY', otherDay: null, shiftBeforeId: null } });
      await double.service.takeBack(HR, 'h1', true);
      expect(double.steps).toEqual(['lock Asha', 'taken back', 'history']);
      expect(double.tx.hrHolidayWork.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ dayOffKept: false }) }));
    });

    it('not one that is gone, the own one, or one of a day that is too old', async () => {
      expect(await status(setup({ [ASHA]: FEAST }).service.takeBack(HR, 'h1', false))).toBe(404);
      expect(await status(setup({ [ASHA]: FEAST }, { line: LINE, userOf: { [ASHA]: 'hr' } }).service.takeBack(HR, 'h1', false))).toBe(403);
      const old = { ...LINE, date: parseDay('2026-12-02'), otherDay: parseDay('2026-11-30') };
      expect(await status(setup({ [ASHA]: FEAST }, { line: { ...old, date: parseDay('2026-11-29') } }).service.takeBack(HR, 'h1', false))).toBe(409);
      // Only the other day is too old: the choice goes, the free day has to stay.
      const { service, steps } = setup({ [ASHA]: FEAST }, { line: old });
      expect(await status(service.takeBack(HR, 'h1', false))).toBe(409);
      expect(steps).not.toContain('taken back');
      expect(await status(service.takeBack(HR, 'h1', true))).toBe('done');
    });
  });
});
