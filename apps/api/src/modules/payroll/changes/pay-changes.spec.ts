import { type HrOffice, HrRules } from '../../../common/auth/hr-office.service';
import type { RequestUser } from '../../../common/types/request-user';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { RuleLine } from '../../hr-settings/company-rules';
import { parseDay } from '../pay-lines';
import { mustWait, waitsForOwner } from './pay-changes';

const line = (value: 'OWNER' | 'HR' | 'OWNER_ALL', from: string): RuleLine => ({ key: 'PAYROLL_APPROVAL', value, validFrom: parseDay(from) });
const TODAY = parseDay('2026-12-26');

describe('whether a change of pay or of an account waits', () => {
  it('is what the setting says today, and never for the Owner', () => {
    expect(mustWait([], TODAY, false)).toBe(false);
    for (const value of ['OWNER', 'HR'] as const) expect(mustWait([line(value, '2026-12-01')], TODAY, false)).toBe(false);
    expect(mustWait([line('OWNER_ALL', '2026-12-26')], TODAY, false)).toBe(true);
    expect(mustWait([line('OWNER_ALL', '2026-12-26')], TODAY, true)).toBe(false);
    expect(mustWait([line('OWNER_ALL', '2026-12-27')], TODAY, false)).toBe(false);
    expect(mustWait([line('OWNER_ALL', '2026-12-01'), line('OWNER', '2026-12-26')], TODAY, false)).toBe(false);
  });

  describe('for somebody who changes it now', () => {
    // Already the 26th in India.
    beforeAll(() => { jest.useFakeTimers({ now: new Date('2026-12-25T19:00:00Z') }); });
    afterAll(() => { jest.useRealTimers(); });

    const asked = (role: 'OWNER' | 'SALES', lines: RuleLine[], isOn = true) => {
      const user = { id: 'u1', companyId: 'c1', role, isHr: role !== 'OWNER' } as unknown as RequestUser;
      const db = { hrCompanyRule: { findMany: async () => lines }, tenantRegionalSettings: { findUnique: async () => null } } as unknown as PrismaService;
      const office = { rulesFor: async () => new HrRules(user, true), has: async (_company: string, feature: string) => isOn && feature === 'hr-payroll' } as unknown as HrOffice;
      return waitsForOwner(db, office, user);
    };
    const all = [line('OWNER_ALL', '2026-12-26')];

    it('it waits, or counts at once', async () => {
      expect(await asked('SALES', all)).toBe('WAITS');
      expect(await asked('SALES', [])).toBe('COUNTS');
      expect(await asked('OWNER', all)).toBe('COUNTS');
    });

    it('it is only for the Owner while the new payroll is switched off, because nobody can say yes then', async () => {
      expect(await asked('SALES', all, false)).toBe('OWNER_ONLY');
      expect(await asked('OWNER', all, false)).toBe('COUNTS');
      expect(await asked('SALES', [line('OWNER', '2026-12-01')], false)).toBe('COUNTS');
    });
  });
});
