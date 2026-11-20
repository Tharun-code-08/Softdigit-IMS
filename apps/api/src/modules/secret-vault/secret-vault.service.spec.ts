import { randomBytes } from 'crypto';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AuditService } from '../audit/audit.service';
import { SecretVaultService } from './secret-vault.service';

const COMPANY = '00000000-0000-4000-8000-000000000001';
const CONNECTION = '00000000-0000-4000-8000-0000000000aa';

describe('a new value for a secret a connection refers to', () => {
  const saved = process.env.SECRET_VAULT_KEYS;
  beforeAll(() => {
    process.env.SECRET_VAULT_KEYS = `s1:${randomBytes(32).toString('base64')}`;
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.SECRET_VAULT_KEYS;
    else process.env.SECRET_VAULT_KEYS = saved;
  });

  const setup = () => {
    const prisma = {
      integrationConnection: {
        findMany: jest.fn(async () => [
          { id: CONNECTION, kind: 'RAZORPAY', headers: {}, auth: { type: 'razorpay_api_key', keyId: 'rzp_live_AbCdEf123456', keySecret: '{{secret:RZP_SECRET}}' } },
          { id: 'other', kind: 'REST', headers: { Authorization: 'Bearer {{secret:ERP_TOKEN}}' }, auth: null },
        ]),
      },
      integrationSync: { findMany: jest.fn(async () => [{ name: 'rzp-payments', entity: 'payment', connectionId: CONNECTION }]) },
      tenantSecret: {
        findUnique: jest.fn(async () => ({ id: 'secret-1' })),
        update: jest.fn(async () => ({ name: 'RZP_SECRET', version: 2, lastUsedAt: null, createdAt: new Date(), updatedAt: new Date() })),
      },
    };
    const service = new SecretVaultService(prisma as unknown as PrismaService, { logTenant: jest.fn(async () => undefined) } as unknown as AuditService);
    const asTenant = <T>(fn: () => Promise<T>) => TenantContext.run({ companyId: COMPANY, inRLSTx: false, systemAccess: false }, fn);
    return { service, prisma, asTenant };
  };
  const user = (permissions: string[]) => ({ id: '00000000-0000-4000-8000-0000000000d1', companyId: COMPANY, permissions }) as unknown as RequestUser;

  it("needs the permissions of the books-writing syncs whose connection uses it: another key reaches another account's records", async () => {
    const t = setup();
    await t.asTenant(async () => {
      await expect(t.service.put(user(['api:manage']), 'RZP_SECRET', 'another_secret')).rejects.toMatchObject({ response: { code: 'SYNC_FORBIDDEN' } });
      expect(t.prisma.tenantSecret.update).not.toHaveBeenCalled();
      await expect(t.service.put(user(['api:manage', 'billing:write']), 'RZP_SECRET', 'another_secret')).resolves.toMatchObject({ name: 'RZP_SECRET', version: 2 });
      // A secret only a webhook connection uses needs nothing more.
      await expect(t.service.put(user(['api:manage']), 'ERP_TOKEN', 'token')).resolves.toBeTruthy();
    });
  });
});
