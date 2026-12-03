import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StorageReconciliationService } from './storage-reconciliation.service';

describe('StorageReconciliationService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('says which object could not be verified, and why', async () => {
    const row = { id: 'obj-1', companyId: 'co-1', storageKind: 'mystery_kind', objectKey: 'co-1/secret-file-name.pdf', status: 'ACTIVE' };
    const prisma = {
      tenantStorageObject: { findMany: jest.fn().mockResolvedValue([row]), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const service = new StorageReconciliationService(prisma as never, {} as never, new ConfigService(), {} as never, {} as never);

    expect(await service.reconcileBatch()).toEqual({ checked: 1, recovered: 0, blocked: 1 });

    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0][0]);
    expect(message).toContain('obj-1');
    expect(message).toContain('mystery_kind');
    expect(message).toContain('co-1');
    expect(message).toContain('Storage source has no verifiable backing identity');
    expect(message).not.toContain('secret-file-name');
    // It's tried again later, after the others.
    expect(prisma.tenantStorageObject.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['obj-1'] } } }));
  });
});
