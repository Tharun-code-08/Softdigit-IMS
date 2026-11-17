import { ForbiddenException } from '@nestjs/common';
import { TenantContext } from '../../common/tenant/tenant-context';
import { RegionalSettingsService } from './regional-settings.service';

const tenant = { id: 'user', role: 'OWNER', permissions: ['settings:write'] } as any;
const ctx = <T>(fn: () => T) => TenantContext.run({ companyId: 'company', inRLSTx: false, systemAccess: false }, fn);

describe('RegionalSettingsService', () => {
  it('uses a personal locale only for presentation, never for the accounting currency', async () => {
    const prisma = { tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ companyId: 'company', locale: 'en-IN', timeZone: 'Asia/Kolkata', accountingCurrency: 'INR', dateStyle: 'medium', numberStyle: 'decimal' }) } } as any;
    const preferences = { getRegional: jest.fn().mockResolvedValue({ locale: 'de-DE', timeZone: 'Europe/Berlin' }) } as any;
    const service = new RegionalSettingsService(prisma, preferences);
    const result = await ctx(() => service.effective(tenant));
    expect(result.presentation).toMatchObject({ locale: 'de-DE', timeZone: 'Europe/Berlin', currency: 'INR' });
  });

  it('rejects non-admin tenant policy updates', async () => {
    const service = new RegionalSettingsService({ tenantRegionalSettings: {} } as any, {} as any);
    await expect(ctx(() => service.update({ ...tenant, role: 'EMPLOYEE', permissions: [] }, { locale: 'de-DE' }))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('accepts a DST-observing IANA zone without converting the stored instant', async () => {
    const prisma = { tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}) } } as any;
    const service = new RegionalSettingsService(prisma, {} as any);
    await expect(ctx(() => service.update(tenant, { timeZone: 'America/New_York' }))).resolves.toEqual({});
    expect(prisma.tenantRegionalSettings.upsert).toHaveBeenCalled();
  });
});
