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

  describe('workspace notices (email plan slice 6)', () => {
    const flush = () => new Promise((resolve) => setImmediate(resolve));
    const people = [
      { id: operator.id, name: 'Karthik', email: 'support@example.com' },
      { id: 'admin-1', name: 'Priya Sharma', email: 'priya@example.com' },
    ];

    it('tells owners and admins when support asks for access', async () => {
      const prisma = {
        company: { findUnique: jest.fn().mockResolvedValue({ id: 'company' }) },
        supportSession: { create: jest.fn().mockResolvedValue({ id: 's1' }) },
        user: { findMany: jest.fn().mockResolvedValue(people) },
      } as any;
      const notices = { notify: jest.fn().mockResolvedValue(undefined) };
      const service = new SupportSessionService(prisma, audit, config, notices as any);
      await service.request(operator, {
        companyId: 'company', purpose: 'Check stock figures', justification: 'Stock report looks wrong',
        requestedPermissions: ['product:read'], requestedResources: ['products'],
        startsAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
      });
      await flush();
      expect(notices.notify).toHaveBeenCalledWith('company', expect.objectContaining({ type: 'support_requested', operatorName: 'Karthik', purpose: 'Check stock figures' }));
    });

    it('names the approver, and the person who ended the access', async () => {
      const session = { id: 's1', operatorId: operator.id, status: SupportSessionStatus.PENDING_APPROVAL, requestedPermissions: ['product:read'], startsAt: new Date(), expiresAt: new Date(Date.now() + 3_600_000) };
      const prisma = {
        supportSession: { findFirst: jest.fn().mockResolvedValue(session), update: jest.fn().mockResolvedValue(session) },
        user: { findMany: jest.fn().mockResolvedValue(people) },
      } as any;
      const notices = { notify: jest.fn().mockResolvedValue(undefined) };
      const service = new SupportSessionService(prisma, audit, config, notices as any);
      const admin = { ...operator, id: 'admin-1', companyId: 'company' };
      await service.approve(admin, 's1');
      prisma.supportSession.findFirst.mockResolvedValue({ ...session, status: SupportSessionStatus.APPROVED });
      await service.revoke(admin, 's1');
      await flush();
      expect(notices.notify).toHaveBeenCalledWith('company', expect.objectContaining({ type: 'support_approved', approvedBy: 'Priya Sharma', operatorName: 'Karthik' }));
      expect(notices.notify).toHaveBeenCalledWith('company', expect.objectContaining({ type: 'support_ended', endedBy: 'Priya Sharma', byWorkspace: true }));
    });

    it('does not fail the action when the notice cannot be prepared', async () => {
      const session = { id: 's1', operatorId: operator.id, status: SupportSessionStatus.APPROVED };
      const prisma = {
        supportSession: { findFirst: jest.fn().mockResolvedValue(session), update: jest.fn().mockResolvedValue(session) },
        user: { findMany: jest.fn().mockRejectedValue(new Error('db down')) },
      } as any;
      const service = new SupportSessionService(prisma, audit, config, { notify: jest.fn() } as any);
      await expect(service.revoke({ ...operator, id: 'admin-1', companyId: 'company' }, 's1')).resolves.toBe(session);
      await flush();
    });
  });
});
