import { ForbiddenException } from '@nestjs/common';
import { SupportSessionStatus } from '@prisma/client';
import { SupportSessionService } from './support-session.service';

describe('SupportSessionService', () => {
  const operator = { id: '00000000-0000-4000-8000-000000000001', email: 'support@example.com', companyId: null, role: 'VIEWER', shopId: null, tenantShopIds: [], permissions: [] } as any;
  const audit = { log: jest.fn(), logRequired: jest.fn(), logTenant: jest.fn() } as any;
  const config = { get: jest.fn().mockReturnValue(undefined) } as any;

  it('refuses a requested permission outside the diagnostic allowlist', async () => {
    const prisma = { company: { findUnique: jest.fn() } } as any;
    const service = new SupportSessionService(prisma, audit, config);
    await expect(service.request(operator, {
      companyId: '00000000-0000-4000-8000-000000000002', purpose: 'Investigate a report discrepancy', justification: 'Investigate a report discrepancy',
      requestedPermissions: ['user:manage'], requestedResources: ['reports'],
      startsAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString(),
    })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.company.findUnique).not.toHaveBeenCalled();
  });

  it('refuses self-approval before changing the pending request', async () => {
    const prisma = { supportSession: { findFirst: jest.fn().mockResolvedValue({ operatorId: operator.id, status: SupportSessionStatus.PENDING_APPROVAL }) } } as any;
    const service = new SupportSessionService(prisma, audit, config);
    await expect(service.approve({ ...operator, companyId: 'company' }, 'session')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.supportSession.update).toBeUndefined();
  });

  it("lists an operator's sessions with the tenant's name", async () => {
    const prisma = {
      supportSession: {
        findMany: jest.fn().mockResolvedValue([{ id: 's1', status: SupportSessionStatus.APPROVED, company: { id: 'c1', companyName: 'Acme Retail' }, approvedBy: null }]),
        count: jest.fn().mockResolvedValue(1),
      },
    } as any;
    const service = new SupportSessionService(prisma, audit, config);
    const result = await service.listForOperator(operator, 1, 25);
    expect(result).toEqual({ data: [{ id: 's1', status: SupportSessionStatus.APPROVED, company: { id: 'c1', name: 'Acme Retail' }, approvedBy: null }], pagination: { page: 1, limit: 25, total: 1 } });
    expect(prisma.supportSession.findMany.mock.calls[0][0].include.company).toEqual({ select: { id: true, companyName: true } });
  });

  it('expires a support session before granting any tenant scope', async () => {
    const prisma = {
      supportSession: {
        findFirst: jest.fn().mockResolvedValue({ id: 'session', companyId: 'company', status: SupportSessionStatus.ACTIVE, startsAt: new Date(Date.now() - 60_000), expiresAt: new Date(Date.now() - 1), grantedPermissions: ['report:view'] }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    } as any;
    const service = new SupportSessionService(prisma, audit, config);
    await expect(service.resolveActive(operator.id, 'session')).rejects.toThrow('expired');
    expect(prisma.supportSession.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { status: SupportSessionStatus.EXPIRED } }));
    expect(audit.logRequired).toHaveBeenCalledWith(expect.objectContaining({ action: 'SUPPORT_SESSION_EXPIRED' }));
  });
});
