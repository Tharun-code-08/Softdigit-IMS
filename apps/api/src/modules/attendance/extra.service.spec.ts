import { RoleName } from '@prisma/client';
import { HrOffice } from '../../common/auth/hr-office.service';
import type { RequestUser } from '../../common/types/request-user';
import { ApprovalsService } from './approvals.service';
import { ExtraService } from './extra.service';
import { loadExtra, loadExtraFacts } from './extra.loader';
import { daysOf, full, holiday, LATER, on, view, worked, type Given } from './extra.testing';
import { loadDays } from './person-days';

jest.mock('./extra.loader', () => ({ ...jest.requireActual<object>('./extra.loader'), loadExtra: jest.fn(), loadExtraFacts: jest.fn() }));
jest.mock('./person-days', () => ({ ...jest.requireActual('./person-days'), loadDays: jest.fn() }));

const HR = { id: 'hr', companyId: 'c1', role: RoleName.ADMIN, permissions: ['employee:write'] } as unknown as RequestUser;
/** By name, as the database lists them. */
const PEOPLE = ['a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000003'];
const NAMES = ['Asha', 'Bala', 'Chitra'];
const FACTS = { person: { usual: [], days: [], shops: [] }, shops: [], rules: [], settings: [], dateOfBirth: null };
/** A long day on the 11th, a holiday on the 14th, and a long week. */
const BUSY: Given = { days: { 14: holiday('14') }, punches: [...worked('10', 4), ...worked('11', 10), ...worked('12', 8), ...worked('13', 8), ...worked('14', 5), ...worked('15', 8), ...worked('16', 8)] };

function prismaOf(people = PEOPLE) {
  return {
    $queryRaw: jest.fn(async () => people.map((id) => ({ id, name: NAMES[PEOPLE.indexOf(id)], employeeCode: 'E1', designation: null, userId: id === PEOPLE[1] ? 'hr' : null }))),
    tenantRegionalSettings: { findUnique: jest.fn(async () => ({ timeZone: 'Asia/Kolkata' })) },
    hrCompanyRule: { findMany: jest.fn(async () => []) }, hrRequest: { findMany: jest.fn(async () => []) }, hrCorrectionRequest: { findMany: jest.fn(async () => []) }, staffPhone: { findMany: jest.fn(async () => []) }, companyMembership: { findMany: jest.fn(async () => []) },
  };
}

beforeEach(() => { jest.useFakeTimers({ now: on('25 12:00'), doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] }); });
afterEach(() => { jest.useRealTimers(); });

describe('the extra time of a month', () => {
  const service = (people = PEOPLE) => new ExtraService(prismaOf(people) as never, new HrOffice({ isEnabled: async () => false } as never));
  const short = ({ data }: Awaited<ReturnType<ExtraService['list']>>) => data.map(({ name, kind, extra, holidayWork }) => `${(extra ?? holidayWork)!.date.slice(8)} ${name} ${extra?.part ?? kind}`);
  beforeEach(() => {
    jest.mocked(loadExtra).mockImplementation(async (_, { employeeIds, clock }) => new Map(employeeIds.map((id) => [id, { theirs: { person: FACTS } as never, view: view({ ...BUSY, clock }) }])));
  });

  it('by day and then by name, with both kinds or one', async () => {
    const all = await service().list(HR, { month: '2027-01' });
    expect(short(all)).toEqual(['11 Asha DAY', '11 Bala DAY', '11 Chitra DAY', '14 Asha HOLIDAY_WORK', '14 Bala HOLIDAY_WORK', '14 Chitra HOLIDAY_WORK']);
    expect(all.meta).toEqual({ nextCursor: null, limit: 60, hasMore: false });
    expect(all.data[0]).toMatchObject({ employeeId: PEOPLE[0], canDecide: true, extra: { found: 120 }, holidayWork: null });
    // The own record: only the Owner decides about it, also without an HR role in the company.
    expect(all.data.map(({ canDecide }) => canDecide)).toEqual([true, false, true, true, false, true]);
    expect(short(await service().list(HR, { month: '2027-01', kind: 'HOLIDAY_WORK' }))).toEqual(['14 Asha HOLIDAY_WORK', '14 Bala HOLIDAY_WORK', '14 Chitra HOLIDAY_WORK']);
    expect((await service().list(HR, { month: '2027-01', kind: 'EXTRA_TIME' })).data).toHaveLength(3);
    // The days beside the month are only there for its weeks.
    expect((await service().list(HR, { month: '2026-12' })).data).toEqual([]);
  });

  it('comes in pages without gaps', async () => {
    const read: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await service().list(HR, { month: '2027-01', take: 4, cursor });
      read.push(...short(page));
      cursor = page.meta.nextCursor ?? undefined;
    } while (cursor);
    expect(read).toEqual(short(await service().list(HR, { month: '2027-01' })));
    // Somebody is gone since the last page: their day comes again, and nobody is left out.
    const { nextCursor } = (await service().list(HR, { month: '2027-01', take: 2 })).meta;
    expect(short(await service([PEOPLE[0], PEOPLE[2]]).list(HR, { month: '2027-01', cursor: nextCursor! }))).toEqual(['11 Asha DAY', '11 Chitra DAY', '14 Asha HOLIDAY_WORK', '14 Chitra HOLIDAY_WORK']);
  });
});

describe('extra time in Approvals', () => {
  const setup = (hasExtra: boolean, { on = [] as string[], logins = [] as object[] } = {}) => {
    const flags = { isEnabled: jest.fn(async (_: string, feature: string) => (hasExtra && feature === 'hr-month-close') || on.includes(feature)) };
    return new ApprovalsService({ ...prismaOf(), companyMembership: { findMany: jest.fn(async () => logins) } } as never, new HrOffice(flags as never), flags as never, { notAgreed: jest.fn() } as never);
  };
  beforeEach(() => {
    jest.mocked(loadExtraFacts).mockReset().mockImplementation(async (_, __, ids) => new Map(ids.map((id) => [id, { confirmations: [], choices: [], jobLines: [], asked: new Set<string>(), answered: new Map<string, Date>() }])));
    jest.mocked(loadDays).mockReset().mockImplementation(async (_, { employeeIds }) => new Map(employeeIds.map((id) => [id, { person: FACTS, days: daysOf(BUSY).filter(({ date }) => date >= full('10') && date <= full('16')) } as never])));
  });

  it('waits there with an id of its own, and the own one is left to the Owner', async () => {
    const approvals = setup(true);
    const { data } = await approvals.list(HR, { take: 100 });
    expect(data.map(({ id, kind }) => [kind, id.slice(37)]).sort()).toEqual([...Array(3).fill(['EXTRA_TIME', `${full('11')}:DAY`]), ...Array(3).fill(['HOLIDAY_WORK', `${full('14')}:HOLIDAY`])]);
    const [extra] = data.filter(({ kind }) => kind === 'EXTRA_TIME');
    expect(extra).toMatchObject({ date: full('11'), day: { date: full('11') }, extra: { found: 120, waits: true }, holidayWork: null, alone: null, forgotten: 0, request: null, phone: null });
    expect(data.filter((line) => 'onlyOwner' in line && line.onlyOwner).map(({ employeeId }) => employeeId)).toEqual([PEOPLE[1], PEOPLE[1]]);
    expect(await approvals.counts(HR, {})).toMatchObject({ total: 6, kinds: { EXTRA_TIME: 3, HOLIDAY_WORK: 3, DAY: 0 }, extra: true });
    // Whole weeks are read for it.
    expect(jest.mocked(loadDays).mock.calls[0][1]).toMatchObject({ from: new Date('2026-11-25'), to: new Date('2027-01-31') });
  });

  it('the own one counts for the Owner alone only where nobody else in HR can decide', async () => {
    const bala = { userId: 'hr', ownEmployeeId: PEOPLE[1], role: { name: RoleName.STAFF } };
    const second = { userId: 'hr2', ownEmployeeId: null, role: { name: RoleName.STAFF } };
    const forOwner = async (approvals: ApprovalsService, user: RequestUser) => {
      const { data } = await approvals.list(user, { take: 100, forOwner: 'true' });
      expect((await approvals.counts(user, {})).forOwner).toBe(data.length);
      return data.map(({ name, kind }) => `${name} ${kind}`).sort();
    };
    // The line tells the person that somebody else decides. That can be another one in HR, so the Owner is not named.
    expect(await forOwner(setup(true), HR)).toEqual([]);
    expect(await forOwner(setup(true, { on: ['hr-office'], logins: [bala] }), { ...HR, isHr: true })).toEqual([]);
    const owner = { ...HR, id: 'owner', role: RoleName.OWNER };
    expect(await forOwner(setup(true, { on: ['hr-office'], logins: [bala] }), owner)).toEqual(['Bala EXTRA_TIME', 'Bala HOLIDAY_WORK']);
    expect(await forOwner(setup(true, { on: ['hr-office'], logins: [bala, second] }), owner)).toEqual([]);
  });

  it('is not there while the company does not have it, and nothing more is read', async () => {
    const approvals = setup(false);
    expect((await approvals.list(HR, { take: 100 })).data).toEqual([]);
    expect(await approvals.counts(HR, {})).toEqual({ total: 0, kinds: { CORRECTION: 0, CHECK_IN: 0, CHECK_OUT: 0, DAY: 0, EXTRA_TIME: 0, HOLIDAY_WORK: 0, LEAVE: 0, PERMISSION: 0, AFTER_LOCK: 0, NEW_PHONE: 0, NOTICE: 0 }, forOwner: 0, withManagers: 0, extra: false });
    expect(loadExtraFacts).not.toHaveBeenCalled();
    expect(jest.mocked(loadDays).mock.calls[0][1]).toMatchObject({ from: new Date(LATER.firstDay), to: new Date(full('25')) });
  });

  it('the days that were only read for a week do not wait there themselves', async () => {
    // Nobody came on 28 November, a day before the first one that can be changed.
    jest.mocked(loadDays).mockImplementation(async (_, { employeeIds }) => new Map(employeeIds.map((id) => [id, { person: FACTS, days: daysOf({}).slice(0, 1).map((day) => ({ ...day, date: '2026-11-28', state: 'NOT_COMPLETE' })) } as never])));
    expect((await setup(true).list(HR, { take: 100 })).data).toEqual([]);
  });
});
