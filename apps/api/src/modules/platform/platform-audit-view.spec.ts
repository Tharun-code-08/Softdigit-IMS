import { PlatformAuditService } from './platform-audit.service';

describe('PlatformAuditService.logViewAtMostEvery', () => {
  function make(recent: unknown) {
    const prisma = { platformAuditLog: { findFirst: jest.fn().mockResolvedValue(recent), create: jest.fn().mockResolvedValue({}) } };
    const audit = { log: jest.fn() };
    return { svc: new PlatformAuditService(audit as never, prisma as never), prisma, audit };
  }

  it('writes one row when the admin has none in the last hour, on the platform trail only', async () => {
    const { svc, prisma, audit } = make(null);
    expect(await svc.logViewAtMostEvery({ userId: 'u', adminEmail: 'a@x', action: 'platform_dashboard_view' })).toBe(true);
    expect(prisma.platformAuditLog.create).toHaveBeenCalledTimes(1);
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('writes nothing when a row from the last hour exists', async () => {
    const { svc, prisma } = make({ id: 'x' });
    expect(await svc.logViewAtMostEvery({ userId: 'u', adminEmail: 'a@x', action: 'platform_dashboard_view' })).toBe(false);
    expect(prisma.platformAuditLog.create).not.toHaveBeenCalled();
    expect(prisma.platformAuditLog.findFirst.mock.calls[0][0].where.createdAt.gte.getTime()).toBeGreaterThan(Date.now() - 3_600_000 - 1000);
  });
});
