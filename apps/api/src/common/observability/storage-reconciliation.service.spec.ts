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

  it('verifies and removes attachment files in their own store', async () => {
    const kind = `assets_${'a'.repeat(64)}`;
    const rows = [
      { id: 'kept', companyId: 'co-1', storageKind: kind, objectKey: 'tenant-co-1/attachments/1/a', status: 'ACTIVE', checksum: 'sum', expectedBytes: 5n },
      { id: 'going', companyId: 'co-1', storageKind: kind, objectKey: 'tenant-co-1/attachments/2/b', status: 'DELETING', checksum: 'sum', expectedBytes: 5n },
    ];
    const prisma = {
      tenantStorageObject: { findMany: jest.fn().mockResolvedValue(rows), updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
    };
    const attachments = {
      kind: () => kind,
      inspect: jest.fn().mockResolvedValue({ bytes: 5, checksum: 'sum' }),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const accounting = { finishDeletion: jest.fn().mockResolvedValue(undefined), confirmStored: jest.fn() };
    const service = new StorageReconciliationService(prisma as never, accounting as never, new ConfigService(), { get: () => attachments } as never, {} as never);

    expect(await service.reconcileBatch()).toEqual({ checked: 2, recovered: 1, blocked: 0 });

    expect(attachments.inspect).toHaveBeenCalledWith('tenant-co-1/attachments/1/a');
    expect(attachments.remove).toHaveBeenCalledWith('tenant-co-1/attachments/2/b');
    expect(accounting.finishDeletion).toHaveBeenCalledWith('co-1', 'going');
  });
});
