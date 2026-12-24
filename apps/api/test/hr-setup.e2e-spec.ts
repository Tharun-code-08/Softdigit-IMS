import { randomUUID } from 'crypto';
import { type HttpException } from '@nestjs/common';
import { BillingCycle, HrHolidayKind, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { AuditService } from '../src/modules/audit/audit.service';
import type { HrHistoryKind } from '../src/modules/employees/hr-history.dto';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import type { SaveHrHolidayDto } from '../src/modules/hr-setup/hr-holidays.dto';
import { HrHolidaysService } from '../src/modules/hr-setup/hr-holidays.service';
import type { SaveHrShopDto } from '../src/modules/hr-setup/hr-shops.dto';
import { HrShopsService } from '../src/modules/hr-setup/hr-shops.service';
import type { NewShiftDto, ShiftDto } from '../src/modules/hr-setup/shifts.dto';
import { ShiftsService } from '../src/modules/hr-setup/shifts.service';
import { ShopsService } from '../src/modules/shops/shops.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/** Noon in India on 24 December 2026, unless a test says otherwise. */
const NOON = new Date('2026-12-24T06:30:00Z');
const RULES: SaveHrShopDto = { latitude: null, longitude: null, radius: 100, outside: 'FLAG', noLocation: 'FLAG', attendanceFrom: null };
const DAY_SHIFT = { starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00', graceMinutes: 10 };
const LATE = { starts: '10:00', ends: '19:00', restFrom: '14:00', restTo: '15:00', graceMinutes: 10 };

/** Shops, shifts and holidays on a real database (no Redis, no HTTP); everybody sees only their own company's rows. */
(process.env.DATABASE_URL ? describe : describe.skip)('Shops, shifts and holidays of HR (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let shops: HrShopsService;
  let shifts: ShiftsService;
  let holidays: HrHolidaysService;
  let history: HrHistoryService;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  type Company = { hr: RequestUser; companyId: string; shopIds: string[] };

  async function company(shopNames = ['Main', 'Second'], timeZone?: string): Promise<Company> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `HS${tag}${n}`, companyName: `Setup ${tag} ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY } });
    companies.push(companyId);
    if (timeZone) await prisma.tenantRegionalSettings.create({ data: { companyId, timeZone } });
    const shopIds: string[] = [];
    for (const name of shopNames) shopIds.push(await shop(companyId, name));
    const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    const { id } = await prisma.user.create({ data: { name: `Owner ${n}`, email: `hs-${tag.toLowerCase()}-u${n}@e2e.local`, passwordHash: 'x', roleId: role.id } });
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId: role.id } });
    return { companyId, shopIds, hr: { id, email: 'owner@e2e.local', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: shopIds, permissions: ['employee:read', 'employee:write'] } };
  }
  const shop = async (companyId: string, shopName: string) => {
    const n = ++seq;
    return (await prisma.shop.create({ data: { companyId, shopNumber: `HS-${tag}-${n}`, shopName, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `hs-${tag.toLowerCase()}-${n}@e2e.local` } })).id;
  };

  /** Runs a call as over HTTP: inside the company, never above it. The clock goes on a little, for the order of the history. */
  const as = <T>(of: Company, fn: (hr: RequestUser) => Promise<T>) => {
    jest.setSystemTime(Date.now() + 1);
    return TenantContext.run({ companyId: of.companyId, inRLSTx: false, systemAccess: false }, async () => await fn(of.hr));
  };
  const saveShop = (of: Company, id: string, more: Partial<SaveHrShopDto>) => as(of, (hr) => shops.save(hr, id, { ...RULES, ...more }));
  const addShift = (of: Company, name: string, more: Partial<NewShiftDto> = {}) => as(of, (hr) => shifts.add(hr, { name, ...DAY_SHIFT, ...more }));
  const timesFrom = (of: Company, id: string, validFrom: string, times = LATE) => as(of, (hr) => shifts.addVersion(hr, id, { ...times, validFrom }));
  const listShifts = (of: Company) => as(of, (hr) => shifts.list(hr));
  const holiday = (more: Partial<SaveHrHolidayDto> = {}): SaveHrHolidayDto => ({ date: '2027-01-15', name: 'Pongal', kind: HrHolidayKind.FESTIVAL, allShops: true, shopIds: [], ...more });
  const forShops = (...shopIds: string[]) => ({ allShops: false, shopIds });
  const addHoliday = (of: Company, more?: Partial<SaveHrHolidayDto>) => as(of, (hr) => holidays.add(hr, holiday(more)));
  const lines = (of: Company, kind: HrHistoryKind = 'setup') => as(of, (hr) => history.list(hr, { kind, take: 100 })).then(({ data }) => data.reverse());
  const lastLine = async (of: Company) => (await lines(of)).at(-1)!;
  /** Status and named field of a refusal, or 'done'. */
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    return [error.getStatus(), (error.getResponse() as { details?: { field?: string } }).details?.field].filter(Boolean).join(' ');
  });
  const states = (shift: ShiftDto) => shift.versions.map((v) => `${v.validFrom ?? 'any'} ${v.starts} ${v.state}`);
  /** Only the clock: the database driver needs its timers. */
  const at = (instant: string | Date) => jest.useFakeTimers({ now: new Date(instant), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    const audit = new AuditService(prisma);
    shops = new HrShopsService(prisma, audit);
    shifts = new ShiftsService(prisma, audit);
    holidays = new HrHolidaysService(prisma, audit);
    history = new HrHistoryService(prisma, new HrOffice({ isEnabled: async () => false } as never));
  });
  beforeEach(() => { at(NOON); });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  it('runs as a database user that row-level security applies to', async () => {
    const [role] = await prisma.$queryRaw<{ bypasses: boolean }[]>`SELECT (rolsuper OR rolbypassrls) AS bypasses FROM pg_roles WHERE rolname = current_user`;
    expect(role.bypasses).toBe(false);
  });

  describe('company separation', () => {
    it('nothing of another company is seen or changed, and it is answered like an unknown id', async () => {
      const [a, b] = [await company(), await company()];
      await saveShop(b, b.shopIds[0], { radius: 200 });
      const theirs = await addShift(b, 'Morning');
      const coming = (await timesFrom(b, theirs.id, '2027-01-05')).versions[0].id;
      const day = await addHoliday(b, forShops(b.shopIds[0]));

      expect((await as(a, (hr) => shops.list(hr))).map((s) => s.id)).toEqual(a.shopIds);
      expect(await listShifts(a)).toEqual([]);
      expect((await as(a, (hr) => holidays.year(hr, 2027))).holidays).toEqual([]);
      expect(await lines(a)).toEqual([]);

      for (const id of [b.shopIds[0], randomUUID()]) {
        await expect(saveShop(a, id, {})).rejects.toThrow('Shop not found.');
        await expect(addHoliday(a, forShops(a.shopIds[0], id))).rejects.toThrow('One of the shops was not found.');
        expect(await refusal(addHoliday(a, forShops(id)))).toBe('400 shopIds');
      }
      for (const id of [theirs.id, randomUUID()]) {
        await expect(as(a, (hr) => shifts.update(hr, id, { name: 'Mine' }))).rejects.toThrow('Shift not found.');
        await expect(timesFrom(a, id, '2027-01-05')).rejects.toThrow('Shift not found.');
        await expect(as(a, (hr) => shifts.takeBack(hr, id, coming))).rejects.toThrow('Shift not found.');
      }
      for (const id of [day.id, randomUUID()]) {
        await expect(as(a, (hr) => holidays.update(hr, id, holiday()))).rejects.toThrow('Holiday not found.');
        await expect(as(a, (hr) => holidays.remove(hr, id))).rejects.toThrow('Holiday not found.');
      }
      // The same names and days are free in every company.
      await addShift(a, 'Morning');
      await addHoliday(a);
    });

    it('the database hides and refuses the rows itself', async () => {
      const [a, b] = [await company(), await company()];
      await saveShop(b, b.shopIds[0], { radius: 200 });
      const { id: shiftId } = await addShift(b, 'Morning');
      await addHoliday(b, forShops(b.shopIds[0]));
      const counts = (of: Company) => as(of, () => Promise.all([prisma.hrShopRules.count(), prisma.shift.count(), prisma.shiftVersion.count(), prisma.hrHoliday.count(), prisma.hrHolidayShop.count()]));
      expect(await counts(b)).toEqual([1, 1, 1, 1, 1]);
      expect(await counts(a)).toEqual([0, 0, 0, 0, 0]);
      const version = { shiftId, starts: 1, ends: 2, validFrom: new Date('2027-01-01') };
      await expect(as(a, () => prisma.shift.create({ data: { companyId: b.companyId, name: 'X' } }))).rejects.toThrow(/row-level security/);
      await expect(as(a, () => prisma.shiftVersion.create({ data: { ...version, companyId: b.companyId } }))).rejects.toThrow(/row-level security/);
      await expect(as(a, () => prisma.hrShopRules.create({ data: { companyId: b.companyId, shopId: b.shopIds[1] } }))).rejects.toThrow(/row-level security/);
      await expect(as(a, () => prisma.hrHoliday.create({ data: { companyId: b.companyId, date: new Date('2027-01-01'), name: 'X', kind: 'NATIONAL', allShops: true } }))).rejects.toThrow(/row-level security/);
    });
  });

  describe('shops', () => {
    it('answers start values until something is saved, by name, active shops only', async () => {
      const own = await company(['Beta', 'Alpha', 'Closed']);
      await prisma.shop.update({ where: { id: own.shopIds[2] }, data: { isActive: false } });
      expect(await as(own, (hr) => shops.list(hr))).toEqual([
        { id: own.shopIds[1], name: 'Alpha', ...RULES },
        { id: own.shopIds[0], name: 'Beta', ...RULES },
      ]);
      await expect(saveShop(own, own.shopIds[2], { radius: 200 })).rejects.toThrow('Shop not found.');
    });

    it('saves, keeps seven decimals, and writes only what changed', async () => {
      const own = await company();
      const [id] = own.shopIds;
      // The start values themselves are no change.
      await saveShop(own, id, {});
      expect(await prisma.hrShopRules.count({ where: { companyId: own.companyId } })).toBe(0);
      const place = { latitude: 13.0827123, longitude: -179.1234567 };
      const saved = await saveShop(own, id, { ...place, radius: 250, outside: 'REFUSE', attendanceFrom: '2027-01-01' });
      expect(saved).toEqual({ id, name: 'Main', ...RULES, ...place, radius: 250, outside: 'REFUSE', attendanceFrom: '2027-01-01' });
      expect((await as(own, (hr) => shops.list(hr)))[0]).toEqual(saved);
      await saveShop(own, id, { ...place, radius: 250, outside: 'REFUSE', attendanceFrom: '2027-01-01' });
      await saveShop(own, id, { radius: 250, outside: 'REFUSE', noLocation: 'REFUSE' });
      expect((await lines(own)).map((l) => [l.action, l.by, l.changes])).toEqual([
        ['SHOP_RULES_CHANGED', expect.stringMatching(/^Owner/), [
          { field: 'shop', from: null, to: 'Main' }, { field: 'latitude', from: null, to: '13.0827123' }, { field: 'longitude', from: null, to: '-179.1234567' },
          { field: 'radius', from: '100', to: '250' }, { field: 'outside', from: 'FLAG', to: 'REFUSE' }, { field: 'attendanceFrom', from: null, to: '2027-01-01' },
        ]],
        ['SHOP_RULES_CHANGED', expect.anything(), [
          { field: 'shop', from: null, to: 'Main' }, { field: 'latitude', from: '13.0827123', to: null }, { field: 'longitude', from: '-179.1234567', to: null },
          { field: 'noLocation', from: 'FLAG', to: 'REFUSE' }, { field: 'attendanceFrom', from: '2027-01-01', to: null },
        ]],
      ]);
    });

    it('names the half of a location that is missing, and too many decimals', async () => {
      const own = await company();
      const save = (more: Partial<SaveHrShopDto>) => refusal(saveShop(own, own.shopIds[0], more));
      expect(await save({ latitude: 13 })).toBe('400 longitude');
      expect(await save({ longitude: 80 })).toBe('400 latitude');
      expect(await save({ latitude: 13.12345678, longitude: 80 })).toBe('400 latitude');
      expect(await save({ latitude: 13, longitude: 0.00000001 })).toBe('400 longitude');
      expect(await save({ latitude: 0, longitude: 0 })).toBe('done');
      expect(await save({ latitude: -90, longitude: 180 })).toBe('done');
    });

    it('the first day of attendance is from last month to a year ahead, and the saved one may stay', async () => {
      const own = await company();
      const from = (attendanceFrom: string | null, radius = 100) => refusal(saveShop(own, own.shopIds[0], { attendanceFrom, radius }));
      expect(await from('2026-10-31')).toBe('400 attendanceFrom');
      expect(await from('2027-12-25')).toBe('400 attendanceFrom');
      expect(await from('2027-12-24')).toBe('done');
      expect(await from('2026-11-01')).toBe('done');
      at('2027-06-10T06:30:00Z');
      expect(await from('2026-11-01', 200)).toBe('done');
      expect(await from('2026-11-02')).toBe('400 attendanceFrom');
      expect(await from(null)).toBe('done');
      expect(await from('2026-11-01')).toBe('400 attendanceFrom');
      // Last month of a January is in the year before.
      at('2027-01-31T06:30:00Z');
      expect(await from('2026-12-01')).toBe('done');
      expect(await from('2026-11-30')).toBe('400 attendanceFrom');
    });

    it('counts the first day of attendance from the day in India, and says the limits in words', async () => {
      const own = await company();
      const from = (attendanceFrom: string) => saveShop(own, own.shopIds[0], { attendanceFrom });
      // 23:59 on 31 December in India.
      at('2026-12-31T18:29:00Z');
      await expect(from('2028-01-01')).rejects.toThrow('Choose a day from 1 November 2026 to 31 December 2027.');
      expect((await from('2026-11-30')).attendanceFrom).toBe('2026-11-30');
      // 00:01 on 1 January in India, still December in Greenwich.
      at('2026-12-31T18:31:00Z');
      await expect(from('2026-11-29')).rejects.toThrow('Choose a day from 1 December 2026 to 1 January 2028.');
      expect((await from('2028-01-01')).attendanceFrom).toBe('2028-01-01');
    });

    it('a shop with holidays or check-in rules is not deleted for good', async () => {
      const own = await company();
      const [id] = own.shopIds;
      // Deleting asks only the database; the plan and the branding are not needed for it.
      const remove = () => as(own, (hr) => new ShopsService(prisma, {} as never, {} as never, {} as never).remove(hr, id));
      const { id: holidayId } = await addHoliday(own, forShops(id));
      await saveShop(own, id, { attendanceFrom: '2027-01-01' });
      await expect(remove()).rejects.toThrow('it still has holidays, check-in rules.');
      await as(own, (hr) => holidays.remove(hr, holidayId));
      await expect(remove()).rejects.toThrow('it still has check-in rules.');
      await saveShop(own, id, { latitude: 13, longitude: 80 });
      await expect(remove()).rejects.toThrow('it still has check-in rules.');
      await saveShop(own, id, {});
      expect(await remove()).toEqual({ ok: true });
    });

    it('two first saves at the same moment both work, and the history follows the order they were saved in', async () => {
      const own = await company();
      await Promise.all([200, 300, 400].map((radius) => saveShop(own, own.shopIds[0], { radius })));
      const steps = (await lines(own)).map((l) => l.changes[1]);
      expect(steps).toHaveLength(3);
      const ends = steps.map((step) => step.to);
      // Each one starts where another one ended; the first from the start value.
      expect(steps.map((step) => step.from).sort()).toEqual(['100', ...ends.filter((end) => steps.some((step) => step.from === end))].sort());
      expect([...ends].sort()).toEqual(['200', '300', '400']);
    });
  });

  describe('shifts', () => {
    it('the first times hold from any day; new times from their day on, and old days keep the old ones', async () => {
      const own = await company();
      const { id, versions } = await addShift(own, 'Morning');
      expect(versions).toEqual([{ id: expect.any(String), ...DAY_SHIFT, validFrom: null, state: 'CURRENT', overnight: false, workMinutes: 480, warnings: [] }]);
      expect(states(await timesFrom(own, id, '2027-01-05'))).toEqual(['2027-01-05 10:00 COMING', 'any 09:00 CURRENT']);
      expect(await refusal(timesFrom(own, id, '2026-12-23'))).toBe('400 validFrom');
      expect(states(await timesFrom(own, id, '2026-12-24', { ...LATE, starts: '08:30' }))).toEqual(['2027-01-05 10:00 COMING', '2026-12-24 08:30 CURRENT', 'any 09:00 PAST']);
      at('2027-01-05T06:30:00Z');
      expect(states((await listShifts(own))[0])).toEqual(['2027-01-05 10:00 CURRENT', '2026-12-24 08:30 PAST', 'any 09:00 PAST']);
    });

    it('warns and never refuses for hours; refuses times that cannot be', async () => {
      const own = await company();
      const night = await addShift(own, 'Night', { starts: '20:00', ends: '09:00', restFrom: null, restTo: null });
      expect(night.versions[0]).toMatchObject({ overnight: true, workMinutes: 780, warnings: ['WORK_OVER_8_HOURS', 'REST_TOO_SHORT', 'SPAN_OVER_12_HOURS'] });
      expect(await refusal(addShift(own, 'A', { ends: '09:00' }))).toBe('400 ends');
      expect(await refusal(addShift(own, 'A', { restTo: null }))).toBe('400 restTo');
      expect(await refusal(timesFrom(own, night.id, '2027-01-05', { ...LATE, restFrom: '09:00' }))).toBe('400 restFrom');
    });

    it('the day changes at midnight in India, not in Greenwich', async () => {
      const own = await company();
      const { id } = await addShift(own, 'Morning');
      // 23:59 on the 24th in India.
      at('2026-12-24T18:29:59Z');
      expect(states(await timesFrom(own, id, '2026-12-25'))).toEqual(['2026-12-25 10:00 COMING', 'any 09:00 CURRENT']);
      const coming = (await listShifts(own))[0].versions[0].id;
      // 00:01 on the 25th in India, still the 24th in Greenwich.
      at('2026-12-24T18:31:00Z');
      expect(states((await listShifts(own))[0])).toEqual(['2026-12-25 10:00 CURRENT', 'any 09:00 PAST']);
      expect(await refusal(timesFrom(own, id, '2026-12-24', { ...LATE, starts: '08:00' }))).toBe('400 validFrom');
      expect(await refusal(as(own, (hr) => shifts.takeBack(hr, id, coming)))).toBe('409');
      expect(await refusal(addHoliday(own, { date: '2026-12-24' }))).toBe('400 reason');
      expect((await addHoliday(own, { date: '2026-12-25' })).past).toBe(false);
      // A company elsewhere has its own day.
      const west = await company(['One'], 'America/New_York');
      const theirs = await addShift(west, 'Morning');
      expect(await refusal(timesFrom(west, theirs.id, '2026-12-24'))).toBe('done');
    });

    it('a later change for the same day replaces the earlier one', async () => {
      const own = await company();
      const { id } = await addShift(own, 'Morning');
      await timesFrom(own, id, '2027-01-05');
      expect(states(await timesFrom(own, id, '2027-01-05', { ...LATE, starts: '11:00' }))).toEqual(['2027-01-05 11:00 COMING', 'any 09:00 CURRENT']);
      expect((await lastLine(own)).changes).toEqual([{ field: 'shift', from: null, to: 'Morning' }, { field: 'validFrom', from: null, to: '2027-01-05' }, { field: 'starts', from: '10:00', to: '11:00' }]);
      // The same times for the same day are no change.
      const before = (await lines(own)).length;
      expect((await timesFrom(own, id, '2027-01-05', { ...LATE, starts: '11:00' })).versions).toHaveLength(2);
      expect(await lines(own)).toHaveLength(before);
    });

    it('keeps new times that equal the ones before them, so the order of the changes does not matter', async () => {
      const own = await company();
      // Back to normal is entered before the season itself.
      const season = await addShift(own, 'Season');
      await timesFrom(own, season.id, '2027-01-05', DAY_SHIFT);
      expect((await lastLine(own)).changes).toEqual([{ field: 'shift', from: null, to: 'Season' }, { field: 'validFrom', from: null, to: '2027-01-05' }]);
      expect(states(await timesFrom(own, season.id, '2026-12-28'))).toEqual(['2027-01-05 09:00 COMING', '2026-12-28 10:00 COMING', 'any 09:00 CURRENT']);
      // The change before it is taken back.
      const later = await addShift(own, 'Later');
      const first = (await timesFrom(own, later.id, '2027-01-05')).versions[0];
      await timesFrom(own, later.id, '2027-01-10');
      expect(states(await as(own, (hr) => shifts.takeBack(hr, later.id, first.id)))).toEqual(['2027-01-10 10:00 COMING', 'any 09:00 CURRENT']);
    });

    it('takes back a change that has not started, and no other', async () => {
      const own = await company();
      const { id, versions: [first] } = await addShift(own, 'Morning');
      const today = (await timesFrom(own, id, '2026-12-24')).versions[0];
      const coming = (await timesFrom(own, id, '2027-01-05', DAY_SHIFT)).versions[0];
      const takeBack = (versionId: string) => as(own, (hr) => shifts.takeBack(hr, id, versionId));
      expect(await refusal(takeBack(first.id))).toBe('409');
      expect(await refusal(takeBack(today.id))).toBe('409');
      expect(await refusal(takeBack(randomUUID()))).toBe('404');
      const other = await addShift(own, 'Evening');
      expect(await refusal(as(own, (hr) => shifts.takeBack(hr, other.id, coming.id)))).toBe('404');
      expect(states(await takeBack(coming.id))).toEqual(['2026-12-24 10:00 CURRENT', 'any 09:00 PAST']);
      expect(await lastLine(own)).toMatchObject({
        action: 'SHIFT_CHANGE_TAKEN_BACK',
        changes: [
          { field: 'shift', from: null, to: 'Morning' }, { field: 'validFrom', from: '2027-01-05', to: null }, { field: 'starts', from: '09:00', to: '10:00' },
          { field: 'ends', from: '18:00', to: '19:00' }, { field: 'restFrom', from: '13:00', to: '14:00' }, { field: 'restTo', from: '14:00', to: '15:00' },
        ],
      });
      expect(await refusal(takeBack(coming.id))).toBe('404');
    });

    it('one name among the shifts in use, whatever the letters; free again after archiving', async () => {
      const own = await company();
      const { id } = await addShift(own, 'Morning');
      expect(await refusal(addShift(own, 'MORNING'))).toBe('409 name');
      // No letter stands for another one.
      const evening = await addShift(own, 'M_rning');
      expect(await refusal(addShift(own, '%'))).toBe('done');
      const change = (of: string, dto: { name?: string; archived?: boolean }) => as(own, (hr) => shifts.update(hr, of, dto));
      expect(await refusal(change(evening.id, { name: 'morning' }))).toBe('409 name');
      expect((await change(id, { name: 'morning' })).name).toBe('morning');

      expect(await change(id, { archived: true })).toMatchObject({ archived: true, versions: [{ state: 'CURRENT' }] });
      expect(await refusal(timesFrom(own, id, '2027-01-05'))).toBe('409');
      const again = await addShift(own, 'Morning');
      expect(await refusal(change(id, { archived: false }))).toBe('409 archived');
      expect(await refusal(change(id, { archived: false, name: 'Morning' }))).toBe('409 name');
      expect((await listShifts(own)).map((s) => [s.name, s.archived])).toEqual([['%', false], ['M_rning', false], ['Morning', false], ['morning', true]]);
      expect(await change(id, { archived: false, name: 'Early' })).toMatchObject({ name: 'Early', archived: false });
      expect(await change(again.id, {})).toMatchObject({ name: 'Morning' });
    });

    it('writes a line for each step, and none when nothing changed', async () => {
      const own = await company();
      const { id } = await addShift(own, 'Morning', { restFrom: null, restTo: null });
      const change = (dto: { name?: string; archived?: boolean }) => as(own, (hr) => shifts.update(hr, id, dto));
      await change({ name: 'Early' });
      await change({ name: 'Early', archived: false });
      await change({ archived: true });
      await change({ archived: false });
      const thing = (to: string) => ({ field: 'shift', from: null, to });
      expect((await lines(own)).map((l) => [l.action, l.changes])).toEqual([
        ['SHIFT_ADDED', [thing('Morning'), { field: 'starts', from: null, to: '09:00' }, { field: 'ends', from: null, to: '18:00' }, { field: 'graceMinutes', from: null, to: '10' }]],
        ['SHIFT_RENAMED', [thing('Early'), { field: 'name', from: 'Morning', to: 'Early' }]],
        ['SHIFT_ARCHIVED', [thing('Early'), { field: 'archived', from: 'false', to: 'true' }]],
        ['SHIFT_RESTORED', [thing('Early'), { field: 'archived', from: 'true', to: 'false' }]],
      ]);
      const logged = await prisma.auditLog.findMany({ where: { companyId: own.companyId, entityType: 'SHIFT' } });
      expect(logged).toHaveLength(4);
    });

    it('two people at the same moment never make two shifts with one name, nor two versions of one day', async () => {
      const own = await company();
      const added = await Promise.all(['Morning', 'morning', 'MORNING', 'Morning'].map((name) => refusal(addShift(own, name))));
      expect(added.sort()).toEqual(['409 name', '409 name', '409 name', 'done']);
      const [{ id }] = await listShifts(own);
      expect(await Promise.all(['11:00', '11:30', '12:00'].map((starts) => refusal(timesFrom(own, id, '2027-01-05', { ...LATE, starts }))))).toEqual(['done', 'done', 'done']);
      expect((await listShifts(own))[0].versions).toHaveLength(2);
    });
  });

  describe('holidays', () => {
    it('one holiday per shop and day, whether for all shops or for a list', async () => {
      const own = await company(['Main', 'Second', 'Third']);
      const [main, second, third] = own.shopIds;
      const first = await addHoliday(own, forShops(second, main));
      expect(first).toEqual({ id: expect.any(String), date: '2027-01-15', name: 'Pongal', kind: 'FESTIVAL', allShops: false, shops: [{ id: main, name: 'Main' }, { id: second, name: 'Second' }], past: false });
      expect(await refusal(addHoliday(own))).toBe('409 date');
      expect(await refusal(addHoliday(own, forShops(third, second)))).toBe('409 date');
      expect(await refusal(addHoliday(own, forShops(third)))).toBe('done');
      const all = await addHoliday(own, { date: '2027-01-26', name: 'Republic Day', kind: 'NATIONAL' });
      expect(all.shops).toEqual([]);
      expect(await refusal(addHoliday(own, { date: '2027-01-26', ...forShops(main) }))).toBe('409 date');
      expect(await refusal(addHoliday(own, { date: '2027-01-26' }))).toBe('409 date');

      const update = (id: string, more: Partial<SaveHrHolidayDto>) => refusal(as(own, (hr) => holidays.update(hr, id, holiday(more))));
      expect(await update(first.id, { allShops: true })).toBe('409 date');
      expect(await update(first.id, forShops(main, third))).toBe('409 date');
      expect(await update(all.id, forShops(main))).toBe('409 date');
      expect(await update(first.id, { name: 'Harvest', ...forShops(main) })).toBe('done');
      expect(await update(all.id, forShops(second))).toBe('done');
    });

    it('needs a list or all shops, not both, and only active shops', async () => {
      const own = await company(['Main', 'Closed']);
      const [main, closed] = own.shopIds;
      const saved = await addHoliday(own, forShops(main, closed));
      await prisma.shop.update({ where: { id: closed }, data: { isActive: false } });
      expect(await refusal(addHoliday(own, { date: '2027-02-01', ...forShops() }))).toBe('400 shopIds');
      expect(await refusal(addHoliday(own, { date: '2027-02-01', allShops: true, shopIds: [main] }))).toBe('400 shopIds');
      expect(await refusal(addHoliday(own, { date: '2027-02-01', ...forShops(closed) }))).toBe('400 shopIds');
      // What was read can be sent back: a shop that closed since may stay in its old list.
      const renamed = await as(own, (hr) => holidays.update(hr, saved.id, holiday({ name: 'Harvest', ...forShops(main, closed) })));
      expect(renamed.shops.map((s) => s.name)).toEqual(['Closed', 'Main']);
    });

    it('the holiday of a closed shop still counts for all shops, because the shop can open again', async () => {
      const own = await company(['Main', 'Closed']);
      await addHoliday(own, forShops(own.shopIds[1]));
      await prisma.shop.update({ where: { id: own.shopIds[1] }, data: { isActive: false } });
      expect(await refusal(addHoliday(own))).toBe('409 date');
      expect(await refusal(addHoliday(own, forShops(own.shopIds[0])))).toBe('done');
    });

    it('a past day needs a reason, for the old day and for the new one', async () => {
      const own = await company();
      const [reason, past, coming] = ['Announced late', '2026-12-23', '2027-01-15'];
      expect(await refusal(addHoliday(own, { date: past }))).toBe('400 reason');
      const saved = await addHoliday(own, { date: past, reason });
      expect(saved.past).toBe(true);
      expect(await lastLine(own)).toMatchObject({ action: 'HOLIDAY_ADDED', reason });
      const update = (more: Partial<SaveHrHolidayDto>) => refusal(as(own, (hr) => holidays.update(hr, saved.id, holiday(more))));
      const remove = (why?: string) => refusal(as(own, (hr) => holidays.remove(hr, saved.id, why)));
      expect(await remove()).toBe('400 reason');
      expect(await update({ date: coming })).toBe('400 reason');
      expect(await update({ date: coming, reason })).toBe('done');
      expect(await update({ date: past })).toBe('400 reason');
      expect(await update({ date: '2026-12-24' })).toBe('done');
      expect(await remove()).toBe('done');
      expect(await remove()).toBe('404');
      expect((await lastLine(own))).toMatchObject({ action: 'HOLIDAY_REMOVED', reason: null });
    });

    it('only last year, this year and next year', async () => {
      const own = await company();
      const reason = 'Moved';
      expect(await refusal(addHoliday(own, { date: '2024-12-31', reason }))).toBe('400 date');
      expect(await refusal(addHoliday(own, { date: '2025-01-01', reason }))).toBe('done');
      expect(await refusal(addHoliday(own, { date: '2027-12-31' }))).toBe('done');
      expect(await refusal(addHoliday(own, { date: '2028-01-01' }))).toBe('400 date');
      const year = (value: number) => refusal(as(own, (hr) => holidays.year(hr, value)));
      expect(await Promise.all([2024, 2025, 2027, 2028].map(year))).toEqual(['400 year', 'done', 'done', '400 year']);
      // 00:01 on 1 January 2027 in India, still 2026 in Greenwich.
      at('2026-12-31T18:31:00Z');
      expect(await refusal(addHoliday(own, { date: '2025-12-31', reason }))).toBe('400 date');
      expect(await refusal(addHoliday(own, { date: '2028-01-01' }))).toBe('done');
      expect(await Promise.all([2025, 2026, 2028, 2029].map(year))).toEqual(['400 year', 'done', 'done', '400 year']);
    });

    it('counts the holidays of each active shop in the year', async () => {
      const own = await company(['Main', 'Second', 'Closed']);
      const [main, second, closed] = own.shopIds;
      await addHoliday(own, { date: '2027-01-26', name: 'Republic Day', kind: 'NATIONAL' });
      await addHoliday(own, forShops(main, closed));
      await addHoliday(own, { date: '2027-12-31', ...forShops(main) });
      await addHoliday(own, { date: '2026-12-31', ...forShops(second) });
      await prisma.shop.update({ where: { id: closed }, data: { isActive: false } });
      const answer = await as(own, (hr) => holidays.year(hr, 2027));
      expect(answer).toMatchObject({
        year: 2027, allowed: { national: 4, festival: 5 },
        shops: [{ id: main, name: 'Main', national: 1, festival: 2 }, { id: second, name: 'Second', national: 1, festival: 0 }],
      });
      expect(answer.holidays.map((h) => h.date)).toEqual(['2027-01-15', '2027-01-26', '2027-12-31']);
    });

    it('writes what changed, also between two shops with one name, and nothing when nothing did', async () => {
      const own = await company(['Main', 'Main']);
      const [one, two] = own.shopIds;
      const { id } = await addHoliday(own, forShops(one));
      const update = (more: Partial<SaveHrHolidayDto>) => as(own, (hr) => holidays.update(hr, id, holiday(more)));
      await update(forShops(one));
      expect((await update(forShops(two))).shops).toEqual([{ id: two, name: 'Main' }]);
      await update({ name: 'Harvest', date: '2027-01-16', kind: 'NATIONAL' });
      await as(own, (hr) => holidays.remove(hr, id));
      const thing = (to: string) => ({ field: 'holiday', from: null, to });
      expect((await lines(own)).map((l) => [l.action, l.changes])).toEqual([
        ['HOLIDAY_ADDED', [thing('Pongal'), { field: 'date', from: null, to: '2027-01-15' }, { field: 'kind', from: null, to: 'FESTIVAL' }, { field: 'allShops', from: null, to: 'false' }, { field: 'shops', from: null, to: 'Main' }]],
        ['HOLIDAY_CHANGED', [thing('Pongal'), { field: 'shops', from: 'Main', to: 'Main' }]],
        ['HOLIDAY_CHANGED', [thing('Harvest'), { field: 'name', from: 'Pongal', to: 'Harvest' }, { field: 'date', from: '2027-01-15', to: '2027-01-16' }, { field: 'kind', from: 'FESTIVAL', to: 'NATIONAL' }, { field: 'allShops', from: 'false', to: 'true' }, { field: 'shops', from: 'Main', to: null }]],
        ['HOLIDAY_REMOVED', [thing('Harvest'), { field: 'date', from: '2027-01-16', to: null }, { field: 'kind', from: 'NATIONAL', to: null }, { field: 'allShops', from: 'true', to: null }]],
      ]);
    });

    it('two people at the same moment never make two holidays for one shop and day', async () => {
      const own = await company(['Main', 'Second', 'Third']);
      const [main, second, third] = own.shopIds;
      const wanted = [{}, forShops(main), forShops(main, second), forShops(second), forShops(third, main)];
      const results = await Promise.all(wanted.map((more) => refusal(addHoliday(own, more))));
      expect(results.filter((r) => r !== 'done').every((r) => r === '409 date')).toBe(true);
      const { shops: counts } = await as(own, (hr) => holidays.year(hr, 2027));
      expect(counts.every((s) => s.festival <= 1)).toBe(true);
      expect(results).toContain('done');
      // Moving two holidays to one day at once is the same.
      const [a, b] = [await addHoliday(own, { date: '2027-03-01' }), await addHoliday(own, { date: '2027-03-02' })];
      const moved = await Promise.all([a, b].map(({ id }) => refusal(as(own, (hr) => holidays.update(hr, id, holiday({ date: '2027-03-03' }))))));
      expect(moved.sort()).toEqual(['409 date', 'done']);
    });
  });

  it('whoever may read the history sees the lines, under their own kind', async () => {
    const own = await company();
    await addShift(own, 'Morning');
    await addHoliday(own);
    // Only employee:write: no pay, no bank data.
    expect((await lines({ ...own, hr: { ...own.hr, permissions: ['employee:write'] } })).map((l) => l.action)).toEqual(['SHIFT_ADDED', 'HOLIDAY_ADDED']);
    expect(await lines(own, 'employee')).toEqual([]);
    const all = await as(own, (hr) => history.list(hr, {}));
    expect(all.data).toHaveLength(2);
    expect(all.data[0]).toMatchObject({ employee: null, runId: null, by: expect.stringMatching(/^Owner/) });
  });

  it('the database holds the cheap rules itself', async () => {
    const own = await company();
    const { companyId, shopIds: [shopId, secondShop] } = own;
    const { id: shiftId } = await addShift(own, 'Morning');
    const version = { companyId, shiftId, starts: 540, ends: 1080, validFrom: new Date('2027-01-05') };
    await prisma.shiftVersion.create({ data: version });
    const bad: [string, () => Prisma.PrismaPromise<unknown>][] = [
      ['two versions of a day', () => prisma.shiftVersion.create({ data: version })],
      ['two first versions', () => prisma.shiftVersion.create({ data: { ...version, validFrom: null } })],
      ['a name in use', () => prisma.shift.create({ data: { companyId, name: 'MORNING' } })],
      ['no length', () => prisma.shiftVersion.create({ data: { ...version, ends: 540, validFrom: new Date('2027-01-06') } })],
      ['a time after midnight', () => prisma.shiftVersion.create({ data: { ...version, ends: 1440, validFrom: new Date('2027-01-06') } })],
      ['half a rest', () => prisma.shiftVersion.create({ data: { ...version, restFrom: 600, validFrom: new Date('2027-01-06') } })],
      ['too much grace', () => prisma.shiftVersion.create({ data: { ...version, graceMinutes: 121, validFrom: new Date('2027-01-06') } })],
      ['half a location', () => prisma.hrShopRules.create({ data: { companyId, shopId, latitude: 1 } })],
      ['a place outside the world', () => prisma.hrShopRules.create({ data: { companyId, shopId, latitude: 91, longitude: 1 } })],
      ['a small radius', () => prisma.hrShopRules.create({ data: { companyId, shopId, radius: 49 } })],
    ];
    for (const [what, write] of bad) expect([what, await write().then(() => 'written', () => 'refused')]).toEqual([what, 'refused']);
    await prisma.hrShopRules.create({ data: { companyId, shopId: secondShop } });
    await expect(prisma.hrShopRules.create({ data: { companyId, shopId: secondShop } })).rejects.toThrow();
    await prisma.shift.create({ data: { companyId, name: 'MORNING', archived: true } });
  });
});
