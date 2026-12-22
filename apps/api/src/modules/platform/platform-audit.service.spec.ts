import { TenantContext } from '../../common/tenant/tenant-context';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AuditLogParams, AuditService } from '../audit/audit.service';
import { PlatformAuditService } from './platform-audit.service';

/** The admin's request: their own company's scope, as the tenant interceptor leaves it. */
const ADMIN_CONTEXT = { companyId: 'admin-company', inRLSTx: false, systemAccess: false };
const BASE = { userId: 'admin-1', adminEmail: 'admin@example.com', action: 'platform_feature_grant' as const };

describe("PlatformAuditService: the workspace's own copy", () => {
  const copies: Array<{ params: AuditLogParams; context: ReturnType<typeof TenantContext.get> }> = [];
  const platformRows: Array<Record<string, unknown>> = [];
  const audit = { log: jest.fn(async (params: AuditLogParams) => void copies.push({ params, context: TenantContext.get() })) };
  const prisma = { platformAuditLog: { create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => void platformRows.push(data)) } };
  const service = new PlatformAuditService(audit as unknown as AuditService, prisma as unknown as PrismaService);
  const act = (args: Partial<Parameters<PlatformAuditService['logPlatformAction']>[0]>) =>
    TenantContext.run(ADMIN_CONTEXT, () => service.logPlatformAction({ ...BASE, ...args }));

  beforeEach(() => {
    copies.length = 0;
    platformRows.length = 0;
  });

  it("is written in the target company's scope, not the admin's", async () => {
    await act({ companyId: 'target' });
    expect(copies.map((c) => [c.params.companyId, c.context])).toEqual([['target', { companyId: 'target', inRLSTx: false, systemAccess: false }]]);
  });

  it('is scoped the same way for a caller that runs with system access or inside a transaction', async () => {
    for (const context of [{ companyId: null, inRLSTx: false, systemAccess: true }, { ...ADMIN_CONTEXT, inRLSTx: true }]) {
      copies.length = 0;
      await TenantContext.run(context, () => service.logPlatformAction({ ...BASE, companyId: 'target' }));
      expect(copies[0].context).toEqual({ companyId: 'target', inRLSTx: false, systemAccess: false });
    }
  });

  it('goes to each of copyCompanyIds in that company’s scope', async () => {
    await act({ copyCompanyIds: ['one', 'two'] });
    expect(copies.map((c) => [c.params.companyId, c.context?.companyId])).toEqual([['one', 'one'], ['two', 'two']]);
    expect(platformRows).toHaveLength(1);
  });

  it('is not written when the tenant must not learn of the action', async () => {
    await act({ companyId: 'target', tenantCopy: false });
    expect(copies).toHaveLength(0);
    expect(platformRows).toHaveLength(1);
  });

  it('takes no tenant scope for an action on no company', async () => {
    await act({});
    expect(copies[0].params.companyId).toBeNull();
    expect(copies[0].context).toEqual(ADMIN_CONTEXT);
  });

  it('holds tenantValues where given, while the platform trail keeps everything', async () => {
    await act({
      companyId: 'target',
      oldValues: { seats: 1, notes: 'internal before' },
      extra: { override: { seats: 2, notes: 'internal after' } },
      tenantValues: { oldValues: { seats: 1 }, extra: { override: { seats: 2 } } },
    });
    expect(copies[0].params).toMatchObject({ oldValues: { seats: 1 }, newValues: { override: { seats: 2 }, platformAction: 'platform_feature_grant' } });
    expect(JSON.stringify(copies[0].params)).not.toContain('internal');
    expect(JSON.stringify(platformRows[0])).toContain('internal before');
    expect(JSON.stringify(platformRows[0])).toContain('internal after');
  });
});
