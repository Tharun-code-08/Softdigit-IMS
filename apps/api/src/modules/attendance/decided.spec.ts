import { clockAt } from './extra.testing';
import { loadDecided } from './decided';

describe('what was decided', () => {
  const asked = { ...clockAt('25 12:00'), companyId: 'c1', todayDate: new Date('2027-01-25') };
  const setup = () => ({ hrExtraTime: { findMany: jest.fn(async () => []) }, hrHolidayWork: { findMany: jest.fn(async () => []) } });

  it('has extra time and work on holidays only while the company has them', async () => {
    const [has, hasNot] = [setup(), setup()];
    for (const kind of ['EXTRA_TIME', 'HOLIDAY_WORK'] as const) {
      expect(await loadDecided(has as never, { ...asked, extra: true }, { kind, take: 10, isLeaveOn: true, isPermissionOn: true })).toEqual([]);
      expect(await loadDecided(hasNot as never, { ...asked, extra: false }, { kind, take: 10, isLeaveOn: true, isPermissionOn: true })).toEqual([]);
    }
    expect([has.hrExtraTime, has.hrHolidayWork].map(({ findMany }) => findMany.mock.calls.length)).toEqual([1, 1]);
    expect([hasNot.hrExtraTime, hasNot.hrHolidayWork].map(({ findMany }) => findMany.mock.calls.length)).toEqual([0, 0]);
  });
});
